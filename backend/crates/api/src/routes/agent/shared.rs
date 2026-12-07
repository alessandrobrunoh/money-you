//! Helpers shared by the agent handlers: settings, the caller's agent scope, AI usage, guardrails, the engine
//! context and household-level audit events.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate, NaiveTime, TimeZone, Utc};
use chrono_tz::Tz;
use entity::{
    account_grants, accounts, agent_runs, agent_settings, ai_usage, article_impacts, articles, holdings, instruments,
    memory_entries, persons, suggestions, user_preferences,
};
use rust_decimal::{Decimal, dec};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DbBackend, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder,
    QuerySelect, Set, Statement, sea_query::Condition,
};
use uuid::Uuid;

use super::engine::{
    self, AgentEngine, Autonomy, BudgetCategorySnapshot, BudgetSnapshot, CategorySnapshot, EngineContext,
    HoldingSnapshot, NewsItem, PersonRef, PortfolioSnapshot, PrivacyMode, SuggestionDraft,
};
use crate::{
    audit::{self, Actor},
    auth::AuthUser,
    authz::{self, AccountCtx, HouseholdCtx, Permission, Role},
    domain::{month, valuation},
    error::{ApiError, ApiResult},
    state::AppState,
};

// ---------- settings ----------

pub fn default_settings(household_id: Uuid) -> agent_settings::ActiveModel {
    agent_settings::ActiveModel {
        household_id: Set(household_id),
        monthly_budget_eur: Set(dec!(5)),
        max_wakes_per_day: Set(6),
        quiet_from: Set(NaiveTime::from_hms_opt(22, 0, 0).unwrap_or_default()),
        quiet_to: Set(NaiveTime::from_hms_opt(7, 0, 0).unwrap_or_default()),
        autonomy: Set("propose".into()),
        paused_until: Set(None),
        updated_at: Set(Utc::now().into()),
        ..Default::default()
    }
}

/// The household's settings, created with the defaults on first read.
pub async fn load_settings(db: &impl ConnectionTrait, household_id: Uuid) -> ApiResult<agent_settings::Model> {
    if let Some(s) = agent_settings::Entity::find_by_id(household_id).one(db).await? {
        return Ok(s);
    }
    agent_settings::Entity::insert(default_settings(household_id)).on_conflict_do_nothing().exec(db).await?;
    agent_settings::Entity::find_by_id(household_id)
        .one(db)
        .await?
        .ok_or_else(|| ApiError::Internal(anyhow::anyhow!("agent settings missing after insert")))
}

pub fn is_paused(s: &agent_settings::Model) -> bool {
    s.paused_until.is_some_and(|until| until > Utc::now())
}

/// Quiet hours `[from, to)`, wrapping past midnight when `from > to`; disabled when `from == to`.
pub fn in_quiet_hours(t: NaiveTime, from: NaiveTime, to: NaiveTime) -> bool {
    if from == to {
        false
    } else if from < to {
        t >= from && t < to
    } else {
        t >= from || t < to
    }
}

pub fn fmt_time(t: NaiveTime) -> String {
    t.format("%H:%M").to_string()
}

pub const DEFAULT_TIMEZONE: Tz = chrono_tz::Europe::Rome;

/// The household's time zone (`agent_settings.timezone`), for quiet hours, per-day limits and "today".
pub fn household_tz(s: &agent_settings::Model) -> Tz {
    s.timezone.parse().unwrap_or(DEFAULT_TIMEZONE)
}

pub fn parse_timezone(field: &str, s: &str) -> ApiResult<Tz> {
    s.trim()
        .parse::<Tz>()
        .map_err(|_| validation(field, format!("`{s}` non è un fuso orario valido (es. Europe/Rome)")))
}

/// Local midnight of `date` as a UTC instant (the first valid instant when DST skips midnight).
fn local_midnight(tz: Tz, date: NaiveDate) -> DateTime<Utc> {
    let midnight = date.and_hms_opt(0, 0, 0).unwrap_or_default();
    (0..4)
        .find_map(|h| tz.from_local_datetime(&(midnight + Duration::hours(h))).earliest())
        .map_or_else(|| midnight.and_utc(), |d| d.with_timezone(&Utc))
}

/// Midnight-to-midnight of the local day containing `at` in `tz`, as UTC instants.
pub fn local_day_bounds(at: DateTime<Utc>, tz: Tz) -> (DateTime<Utc>, DateTime<Utc>) {
    let date = at.with_timezone(&tz).date_naive();
    (local_midnight(tz, date), local_midnight(tz, date + Duration::days(1)))
}

/// The first instant of next month in `tz` ("non te lo ripropongo questo mese").
pub fn start_of_next_month(at: DateTime<Utc>, tz: Tz) -> DateTime<Utc> {
    let local = at.with_timezone(&tz).date_naive();
    let first = local.with_day(1).unwrap_or(local);
    let next = if first.month() == 12 {
        NaiveDate::from_ymd_opt(first.year() + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(first.year(), first.month() + 1, 1)
    };
    local_midnight(tz, next.unwrap_or(first + Duration::days(31)))
}

pub fn autonomy(s: &agent_settings::Model) -> Autonomy {
    if s.autonomy == "observe" { Autonomy::Observe } else { Autonomy::Propose }
}

// ---------- AI usage and guardrails ----------

pub async fn month_usage(db: &impl ConnectionTrait, household_id: Uuid) -> ApiResult<(Decimal, i32)> {
    Ok(ai_usage::Entity::find_by_id((household_id, month::current()))
        .one(db)
        .await?
        .map_or((Decimal::ZERO, 0), |u| (u.cost_eur, u.calls)))
}

/// Add cost and calls to the current month's ledger.
pub async fn bump_usage(db: &impl ConnectionTrait, household_id: Uuid, cost: Decimal, calls: i32) -> ApiResult<()> {
    db.execute_raw(Statement::from_sql_and_values(
        DbBackend::Postgres,
        "INSERT INTO ai_usage (household_id, month, cost_eur, calls) VALUES ($1, $2, $3, $4) \
         ON CONFLICT (household_id, month) DO UPDATE \
         SET cost_eur = ai_usage.cost_eur + EXCLUDED.cost_eur, calls = ai_usage.calls + EXCLUDED.calls",
        [household_id.into(), month::current().into(), cost.into(), calls.into()],
    ))
    .await?;
    Ok(())
}

/// 409 when the next call would push the month over the budget ("si ferma da solo al limite").
pub async fn ensure_budget(
    db: &impl ConnectionTrait,
    settings: &agent_settings::Model,
    estimate: Decimal,
) -> ApiResult<()> {
    let (spent, _) = month_usage(db, settings.household_id).await?;
    if spent + estimate > settings.monthly_budget_eur {
        return Err(ApiError::Conflict(BUDGET_EXHAUSTED.into()));
    }
    Ok(())
}

/// 409 message of [`ensure_budget`]; the scheduler matches it to skip a wake with reason `budget`.
pub const BUDGET_EXHAUSTED: &str = "Il budget AI di questo mese è esaurito";
/// 409 message of [`ensure_not_paused`]; the scheduler matches it to skip a wake with reason `paused`.
pub const AGENT_PAUSED: &str = "L'agente è in pausa";

pub fn ensure_not_paused(settings: &agent_settings::Model) -> ApiResult<()> {
    if is_paused(settings) { Err(ApiError::Conflict(AGENT_PAUSED.into())) } else { Ok(()) }
}

// ---------- scope ----------

/// An account the caller can see, with their effective permissions on it.
#[derive(Debug, Clone)]
pub struct ScopedAccount {
    pub account: accounts::Model,
    pub permissions: Vec<Permission>,
}

/// The caller inside their household plus the accounts on which they may use the agent (`agent.use`).
/// The agent acts with the caller's permissions (D9), so it never reads accounts outside this set.
pub struct AgentScope {
    pub hh: HouseholdCtx,
    pub accounts: Vec<ScopedAccount>,
}

impl AgentScope {
    pub fn household_id(&self) -> Uuid {
        self.hh.household_id
    }

    pub fn person_id(&self) -> Uuid {
        self.hh.person.id
    }

    pub fn account_ids(&self) -> Vec<Uuid> {
        self.accounts.iter().map(|a| a.account.id).collect()
    }

    pub fn can_use(&self, account_id: Uuid) -> bool {
        self.accounts.iter().any(|a| a.account.id == account_id)
    }

    /// Rows with no account are household-wide; others need `agent.use` on their account.
    pub fn sees(&self, account_id: Option<Uuid>) -> bool {
        account_id.is_none_or(|id| self.can_use(id))
    }

    /// `account_id IS NULL OR account_id IN (scope)` for a nullable account column.
    pub fn visible_condition<C: ColumnTrait>(&self, column: C) -> Condition {
        Condition::any().add(column.is_null()).add(column.is_in(self.account_ids()))
    }

    pub fn require_admin(&self) -> ApiResult<()> {
        if self.hh.is_admin() { Ok(()) } else { Err(ApiError::forbidden("household.admin")) }
    }

    /// Runs the caller sees: those done on their behalf, household-wide ones (no person), and every run about an
    /// account where they have `agent.use`.
    pub fn visible_runs(&self) -> Condition {
        Condition::any()
            .add(agent_runs::Column::OnBehalfOf.is_null())
            .add(agent_runs::Column::OnBehalfOf.eq(self.person_id()))
            .add(agent_runs::Column::AccountId.is_in(self.account_ids()))
    }
}

// ---------- engine selection ----------

/// The person's privacy mode (`user_preferences.ai_mode`, default `cloud_anonymized`).
pub async fn privacy_mode(db: &impl ConnectionTrait, user_id: Uuid) -> ApiResult<PrivacyMode> {
    Ok(user_preferences::Entity::find_by_id(user_id)
        .one(db)
        .await?
        .map_or(PrivacyMode::CloudAnonymized, |p| PrivacyMode::parse(&p.ai_mode)))
}

/// The engine for this call: chosen from the configuration and the privacy mode of the person it works for.
pub async fn engine_for(state: &AppState, scope: &AgentScope) -> ApiResult<Box<dyn AgentEngine>> {
    let mode = privacy_mode(&state.db, scope.hh.user_id).await?;
    Ok(engine::select(&state.config, mode))
}

pub async fn scope(db: &impl ConnectionTrait, user: &AuthUser) -> ApiResult<AgentScope> {
    let hh = authz::household(db, user).await?;
    scope_of(db, hh).await
}

/// The scope of a person the agent works for without a request (scheduled wakes). `None` for people without a
/// login (children, externals): the agent acts with someone's permissions, never with none.
pub async fn scope_for_person(db: &impl ConnectionTrait, person: persons::Model) -> ApiResult<Option<AgentScope>> {
    let Some(user_id) = person.user_id else {
        return Ok(None);
    };
    let hh = HouseholdCtx { user_id, household_id: person.household_id, person };
    Ok(Some(scope_of(db, hh).await?))
}

async fn scope_of(db: &impl ConnectionTrait, hh: HouseholdCtx) -> ApiResult<AgentScope> {
    let accounts = authz::visible_accounts(db, hh.person.id)
        .await?
        .into_iter()
        .filter(|(a, _)| a.household_id == hh.household_id)
        .filter_map(|(account, grant)| {
            let role = Role::parse(&grant.role)?;
            let permissions = authz::effective_permissions(role, &grant.permission_overrides);
            permissions.contains(&Permission::AgentUse).then_some(ScopedAccount { account, permissions })
        })
        .collect();
    Ok(AgentScope { hh, accounts })
}

/// Resolve an account the caller names for the agent: must be in their household and allow `agent.use`.
pub async fn agent_account(
    db: &impl ConnectionTrait,
    user: &AuthUser,
    scope: &AgentScope,
    account_id: Uuid,
) -> ApiResult<AccountCtx> {
    let ctx = authz::account(db, user, account_id).await?;
    if ctx.household_id() != scope.household_id() {
        return Err(ApiError::NotFound("account"));
    }
    ctx.require(Permission::AgentUse)?;
    Ok(ctx)
}

/// The account the agent works on when none is named: the active one if the agent may use it, else the first.
pub async fn default_account(db: &impl ConnectionTrait, scope: &AgentScope) -> ApiResult<Option<ScopedAccount>> {
    let active =
        user_preferences::Entity::find_by_id(scope.hh.user_id).one(db).await?.and_then(|p| p.active_account_id);
    let chosen =
        active.and_then(|id| scope.accounts.iter().find(|a| a.account.id == id)).or_else(|| scope.accounts.first());
    Ok(chosen.cloned())
}

// ---------- engine context ----------

pub async fn portfolio_snapshot(
    db: &impl ConnectionTrait,
    account: &accounts::Model,
    permissions: &[Permission],
) -> ApiResult<PortfolioSnapshot> {
    let v = valuation::load(db, account.id).await?;
    let keys: HashMap<Uuid, &str> = v.categories.iter().map(|c| (c.id, c.key.as_str())).collect();
    let instrument_ids: Vec<Uuid> = v.holdings.iter().filter_map(|(h, _)| h.instrument_id).collect();
    let tickers: HashMap<Uuid, String> = if instrument_ids.is_empty() {
        HashMap::new()
    } else {
        instruments::Entity::find()
            .filter(instruments::Column::Id.is_in(instrument_ids))
            .all(db)
            .await?
            .into_iter()
            .map(|i| (i.id, i.ticker))
            .collect()
    };
    let holdings = v
        .holdings
        .iter()
        .map(|(h, value)| HoldingSnapshot {
            name: h.name.clone(),
            ticker: h.instrument_id.and_then(|i| tickers.get(&i).cloned()),
            category_key: keys.get(&h.category_id).map(|k| (*k).to_owned()).unwrap_or_default(),
            value: *value,
            change_pct_day: h.instrument_id.and_then(|i| v.prices.get(&i)).map(|q| q.change_pct_day),
        })
        .collect();
    let categories = v
        .allocation
        .categories
        .iter()
        .map(|c| CategorySnapshot {
            key: c.key.clone(),
            label: c.label.clone(),
            role: c.role.clone(),
            value: c.value,
            weight_pct: c.weight_pct,
            target_pct: c.target_pct,
            deviation_pts: c.deviation_pts,
            off_target: c.off_target,
        })
        .collect();
    let (day_return_pct, week_return_pct) = crate::routes::portfolio::day_and_week_returns(db, account.id, &v).await?;
    Ok(PortfolioSnapshot {
        account_id: account.id,
        account_name: account.name.clone(),
        show_amounts: permissions.contains(&Permission::BalanceView),
        total: v.allocation.total,
        day_return_pct,
        week_return_pct,
        adherence_pct: v.allocation.adherence_pct,
        tolerance_pts: v.allocation.tolerance_pts,
        categories,
        holdings,
        quotes: v.prices.len(),
        quotes_as_of: v.prices.values().map(|q| q.as_of.with_timezone(&Utc)).max(),
    })
}

/// Instruments held (open holdings) in the given accounts.
pub async fn held_instruments(db: &impl ConnectionTrait, account_ids: Vec<Uuid>) -> ApiResult<Vec<holdings::Model>> {
    if account_ids.is_empty() {
        return Ok(vec![]);
    }
    Ok(holdings::Entity::find()
        .filter(holdings::Column::AccountId.is_in(account_ids))
        .filter(holdings::Column::ClosedAt.is_null())
        .filter(holdings::Column::InstrumentId.is_not_null())
        .all(db)
        .await?)
}

/// Recent news on instruments held in the given accounts, newest first.
pub async fn news_for(db: &impl ConnectionTrait, account_ids: Vec<Uuid>, limit: u64) -> ApiResult<Vec<NewsItem>> {
    let held: HashSet<Uuid> =
        held_instruments(db, account_ids).await?.into_iter().filter_map(|h| h.instrument_id).collect();
    if held.is_empty() {
        return Ok(vec![]);
    }
    let impacts = article_impacts::Entity::find()
        .filter(article_impacts::Column::InstrumentId.is_in(held.iter().copied()))
        .all(db)
        .await?;
    if impacts.is_empty() {
        return Ok(vec![]);
    }
    let article_ids: HashSet<Uuid> = impacts.iter().map(|i| i.article_id).collect();
    let arts = articles::Entity::find()
        .filter(articles::Column::Id.is_in(article_ids))
        .order_by_desc(articles::Column::PublishedAt)
        .limit(limit)
        .all(db)
        .await?;
    let names: HashMap<Uuid, String> = instruments::Entity::find()
        .filter(instruments::Column::Id.is_in(held.iter().copied()))
        .all(db)
        .await?
        .into_iter()
        .map(|i| (i.id, i.name))
        .collect();
    Ok(arts
        .into_iter()
        .map(|a| {
            let mine: Vec<&article_impacts::Model> = impacts.iter().filter(|i| i.article_id == a.id).collect();
            let level = strongest_level(mine.iter().map(|i| i.level.as_str()));
            let direction = mine.first().map(|i| i.direction.clone()).unwrap_or_else(|| "neutral".into());
            NewsItem {
                title: a.title,
                publisher: a.publisher,
                url: a.url,
                level: level.into(),
                direction,
                instruments: mine.iter().filter_map(|i| names.get(&i.instrument_id).cloned()).collect(),
            }
        })
        .collect())
}

pub fn level_rank(level: &str) -> u8 {
    match level {
        "high" => 3,
        "medium" => 2,
        _ => 1,
    }
}

pub fn strongest_level<'a>(levels: impl Iterator<Item = &'a str>) -> &'a str {
    levels.max_by_key(|l| level_rank(l)).unwrap_or("low")
}

/// Everything the engine needs, restricted to what the caller may see.
pub async fn engine_context(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    settings: &agent_settings::Model,
    account: Option<(&accounts::Model, &[Permission])>,
) -> ApiResult<EngineContext> {
    let portfolio = match account {
        Some((a, perms)) => Some(portfolio_snapshot(db, a, perms).await?),
        None => None,
    };
    let news_accounts = portfolio.as_ref().map(|p| vec![p.account_id]).unwrap_or_default();
    let news = news_for(db, news_accounts, 10).await?;
    let memory = memory_entries::Entity::find()
        .filter(memory_entries::Column::HouseholdId.eq(scope.household_id()))
        .filter(
            Condition::any()
                .add(memory_entries::Column::PersonId.is_null())
                .add(memory_entries::Column::PersonId.eq(scope.person_id())),
        )
        .order_by_desc(memory_entries::Column::CreatedAt)
        .limit(50)
        .all(db)
        .await?
        .into_iter()
        .map(|m| m.text)
        .collect();
    let people = people(db, scope, portfolio.as_ref().map(|p| p.account_id)).await?;
    let person_role = people
        .iter()
        .find(|(id, _)| *id == scope.person_id())
        .map_or_else(|| "titolare".to_owned(), |(_, p)| p.role.clone());
    let now = Utc::now();
    let today = now.with_timezone(&household_tz(settings)).date_naive();
    let budget = match account {
        // The budget routes need `account.view` + `balance.view`: the agent sees the budget under the same rule.
        Some((a, perms)) if perms.contains(&Permission::AccountView) && perms.contains(&Permission::BalanceView) => {
            Some(budget_snapshot(db, a.id, month::start_of(today)).await?)
        }
        _ => None,
    };
    Ok(EngineContext {
        now,
        today,
        tz: household_tz(settings),
        person_name: scope.hh.person.display_name.clone(),
        person_role,
        people: people.into_iter().map(|(_, p)| p).collect(),
        autonomy: autonomy(settings),
        portfolio,
        budget,
        memory,
        news,
    })
}

/// The month's budget as `GET /budget/{month}` computes it (`budget::month_summary`), trimmed for the engine.
pub async fn budget_snapshot(db: &impl ConnectionTrait, account_id: Uuid, m: NaiveDate) -> ApiResult<BudgetSnapshot> {
    let s = crate::routes::budget::month_summary(db, account_id, m).await?;
    let mut categories: Vec<BudgetCategorySnapshot> = s
        .categories
        .into_iter()
        .filter(|c| !c.spent.is_zero())
        .map(|c| BudgetCategorySnapshot {
            label: c.label,
            spent: c.spent,
            cap: c.cap,
            used_pct: c.used_pct,
            status: c.status.to_owned(),
        })
        .collect();
    categories.sort_by_key(|c| std::cmp::Reverse(c.spent));
    Ok(BudgetSnapshot {
        month: m,
        variable_budget: s.variable_budget,
        total_spent: s.total_spent,
        remaining_budget: s.remaining_budget,
        spent_pct: s.spent_pct,
        over_budget: s.over_budget,
        days_in_month: s.days_in_month,
        days_passed: s.days_passed,
        categories,
        uncategorized_spent: s.uncategorized_spent,
    })
}

fn role_label(role: Role) -> &'static str {
    match role {
        Role::Owner => "titolare",
        Role::CoOwner => "cointestatario",
        Role::Guardian => "tutore",
        Role::Viewer => "lettore",
        Role::Beneficiary => "beneficiario",
    }
}

fn household_role_label(role: &str) -> &'static str {
    match role {
        "admin" => "titolare",
        "external" => "esterno",
        _ => "familiare",
    }
}

/// Household members with the role the anonymizer uses: their grant on the account in context, else their
/// household role. Repeated roles are numbered ("cointestatario 2") so the model can tell people apart.
pub async fn people(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    account_id: Option<Uuid>,
) -> ApiResult<Vec<(Uuid, PersonRef)>> {
    let members = persons::Entity::find()
        .filter(persons::Column::HouseholdId.eq(scope.household_id()))
        .order_by_asc(persons::Column::CreatedAt)
        .all(db)
        .await?;
    let grants: HashMap<Uuid, String> = match account_id {
        Some(id) => account_grants::Entity::find()
            .filter(account_grants::Column::AccountId.eq(id))
            .filter(account_grants::Column::Status.eq("active"))
            .all(db)
            .await?
            .into_iter()
            .map(|g| (g.person_id, g.role))
            .collect(),
        None => HashMap::new(),
    };
    let mut seen: HashMap<&'static str, usize> = HashMap::new();
    let mut out = Vec::with_capacity(members.len());
    for m in members {
        let base = grants
            .get(&m.id)
            .and_then(|r| Role::parse(r))
            .map_or_else(|| household_role_label(&m.household_role), role_label);
        let n = seen.entry(base).or_insert(0);
        *n += 1;
        let role = if *n == 1 { base.to_owned() } else { format!("{base} {n}") };
        out.push((m.id, PersonRef { name: m.display_name, role }));
    }
    Ok(out)
}

// ---------- suggestions ----------

/// Store a proposal: refresh the open one of the same kind on the account instead of piling up duplicates, and
/// skip it while the person has snoozed that kind (`ignored_until` in the future). Returns the stored id.
pub async fn upsert_suggestion(
    db: &impl ConnectionTrait,
    household_id: Uuid,
    account_id: Option<Uuid>,
    run_id: Option<Uuid>,
    s: &SuggestionDraft,
) -> ApiResult<Option<Uuid>> {
    let same = || {
        suggestions::Entity::find()
            .filter(suggestions::Column::HouseholdId.eq(household_id))
            .filter(suggestions::Column::Kind.eq(s.kind.as_str()))
            .filter(match account_id {
                Some(id) => suggestions::Column::AccountId.eq(id),
                None => suggestions::Column::AccountId.is_null(),
            })
    };
    let snoozed = same().filter(suggestions::Column::IgnoredUntil.gt(Utc::now())).one(db).await?.is_some();
    if snoozed {
        return Ok(None);
    }
    match same().filter(suggestions::Column::Status.eq("open")).one(db).await? {
        Some(e) => {
            let mut am = e.into_active_model();
            if run_id.is_some() {
                am.run_id = Set(run_id);
            }
            am.title = Set(s.title.clone());
            am.body = Set(s.body.clone());
            am.payload = Set(s.payload.clone());
            Ok(Some(am.update(db).await?.id))
        }
        None => {
            let saved = suggestions::ActiveModel {
                id: Set(Uuid::now_v7()),
                household_id: Set(household_id),
                account_id: Set(account_id),
                run_id: Set(run_id),
                kind: Set(s.kind.clone()),
                title: Set(s.title.clone()),
                body: Set(s.body.clone()),
                payload: Set(s.payload.clone()),
                status: Set("open".into()),
                resolved_by: Set(None),
                resolved_at: Set(None),
                created_at: Set(Utc::now().into()),
                ignored_until: Set(None),
            }
            .insert(db)
            .await?;
            Ok(Some(saved.id))
        }
    }
}

// ---------- audit ----------

/// A household-level audit event by the caller (optionally about one account).
pub async fn audit_household(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    account_id: Option<Uuid>,
    action: &str,
    subject_id: Option<Uuid>,
    after: Option<serde_json::Value>,
) -> ApiResult<()> {
    audit::Event {
        household_id: scope.household_id(),
        account_id,
        actor: Actor::Person(scope.person_id()),
        action,
        subject_id,
        before: None,
        after,
    }
    .record(db)
    .await
}

// ---------- parsing ----------

pub fn parse_time(field: &str, s: &str) -> ApiResult<NaiveTime> {
    NaiveTime::parse_from_str(s, "%H:%M").map_err(|_| {
        ApiError::Validation(serde_json::json!({ field: [format!("L'orario `{s}` deve essere nel formato HH:MM")] }))
    })
}

pub fn validation(field: &str, msg: impl Into<String>) -> ApiError {
    ApiError::Validation(serde_json::json!({ field: [msg.into()] }))
}

/// Accept either an RFC 3339 timestamp or a plain `YYYY-MM-DD` date (midnight UTC).
pub fn parse_instant(field: &str, s: &str) -> ApiResult<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(s)
        .ok()
        .or_else(|| {
            chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
                .ok()
                .and_then(|d| d.and_hms_opt(0, 0, 0))
                .map(|dt| dt.and_utc().fixed_offset())
        })
        .ok_or_else(|| {
            ApiError::BadRequest(format!("Data non valida in `{field}`: usa il formato RFC 3339 o AAAA-MM-GG"))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(h: u32, m: u32) -> NaiveTime {
        NaiveTime::from_hms_opt(h, m, 0).unwrap()
    }

    #[test]
    fn quiet_hours_wrap_midnight() {
        assert!(in_quiet_hours(t(23, 0), t(22, 0), t(7, 0)));
        assert!(in_quiet_hours(t(3, 0), t(22, 0), t(7, 0)));
        assert!(!in_quiet_hours(t(7, 0), t(22, 0), t(7, 0)));
        assert!(!in_quiet_hours(t(12, 0), t(22, 0), t(7, 0)));
        assert!(in_quiet_hours(t(13, 0), t(12, 0), t(14, 0)));
        assert!(!in_quiet_hours(t(13, 0), t(9, 0), t(9, 0)));
    }

    fn utc(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn local_days_follow_the_household_time_zone() {
        // 23:30 UTC on Dec 7 is already Dec 8 in Rome (UTC+1).
        let (start, end) = local_day_bounds(utc("2026-12-07T23:30:00Z"), chrono_tz::Europe::Rome);
        assert_eq!(start, utc("2026-12-07T23:00:00Z"));
        assert_eq!(end, utc("2026-12-08T23:00:00Z"));
        // The day clocks go forward has 23 hours.
        let (start, end) = local_day_bounds(utc("2027-03-28T12:00:00Z"), chrono_tz::Europe::Rome);
        assert_eq!(end - start, Duration::hours(23));
        assert_eq!(
            start_of_next_month(utc("2026-12-31T23:30:00Z"), chrono_tz::Europe::Rome),
            utc("2027-01-31T23:00:00Z")
        );
        assert_eq!(
            start_of_next_month(utc("2026-12-15T10:00:00Z"), chrono_tz::Europe::Rome),
            utc("2026-12-31T23:00:00Z")
        );
    }

    #[test]
    fn time_zones_are_validated() {
        assert_eq!(parse_timezone("timezone", "Asia/Tokyo").unwrap(), chrono_tz::Asia::Tokyo);
        assert!(parse_timezone("timezone", "Mars/Olympus").is_err());
        assert!(parse_timezone("timezone", "+01:00").is_err());
    }

    #[test]
    fn strongest_level_wins() {
        assert_eq!(strongest_level(["low", "high", "medium"].into_iter()), "high");
        assert_eq!(strongest_level(std::iter::empty()), "low");
    }
}
