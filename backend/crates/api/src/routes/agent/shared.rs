//! Helpers shared by the agent handlers: settings, the caller's agent scope, AI usage, guardrails, the engine
//! context and household-level audit events.

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, FixedOffset, NaiveTime, Utc};
use entity::{
    accounts, agent_settings, ai_usage, article_impacts, articles, holdings, instruments,
    memory_entries, user_preferences,
};
use rust_decimal::{Decimal, dec};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbBackend, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
    Set, Statement, sea_query::Condition,
};
use uuid::Uuid;

use super::engine::{
    Autonomy, CategorySnapshot, EngineContext, HoldingSnapshot, NewsItem, PortfolioSnapshot, engine,
};
use crate::{
    audit::{self, Actor},
    auth::AuthUser,
    authz::{self, AccountCtx, HouseholdCtx, Permission, Role},
    domain::{month, valuation},
    error::{ApiError, ApiResult},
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
    }
}

/// The household's settings, created with the defaults on first read.
pub async fn load_settings(
    db: &impl ConnectionTrait,
    household_id: Uuid,
) -> ApiResult<agent_settings::Model> {
    if let Some(s) = agent_settings::Entity::find_by_id(household_id)
        .one(db)
        .await?
    {
        return Ok(s);
    }
    agent_settings::Entity::insert(default_settings(household_id))
        .on_conflict_do_nothing()
        .exec(db)
        .await?;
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

pub fn autonomy(s: &agent_settings::Model) -> Autonomy {
    if s.autonomy == "observe" {
        Autonomy::Observe
    } else {
        Autonomy::Propose
    }
}

// ---------- AI usage and guardrails ----------

pub async fn month_usage(
    db: &impl ConnectionTrait,
    household_id: Uuid,
) -> ApiResult<(Decimal, i32)> {
    Ok(
        ai_usage::Entity::find_by_id((household_id, month::current()))
            .one(db)
            .await?
            .map_or((Decimal::ZERO, 0), |u| (u.cost_eur, u.calls)),
    )
}

/// Add cost and calls to the current month's ledger.
pub async fn bump_usage(
    db: &impl ConnectionTrait,
    household_id: Uuid,
    cost: Decimal,
    calls: i32,
) -> ApiResult<()> {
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
        return Err(ApiError::Conflict("monthly AI budget exhausted".into()));
    }
    Ok(())
}

pub fn ensure_not_paused(settings: &agent_settings::Model) -> ApiResult<()> {
    if is_paused(settings) {
        Err(ApiError::Conflict("the agent is paused".into()))
    } else {
        Ok(())
    }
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
        Condition::any()
            .add(column.is_null())
            .add(column.is_in(self.account_ids()))
    }

    pub fn require_admin(&self) -> ApiResult<()> {
        if self.hh.is_admin() {
            Ok(())
        } else {
            Err(ApiError::forbidden("household.admin"))
        }
    }
}

pub async fn scope(db: &impl ConnectionTrait, user: &AuthUser) -> ApiResult<AgentScope> {
    let hh = authz::household(db, user).await?;
    let accounts = authz::visible_accounts(db, hh.person.id)
        .await?
        .into_iter()
        .filter(|(a, _)| a.household_id == hh.household_id)
        .filter_map(|(account, grant)| {
            let role = Role::parse(&grant.role)?;
            let permissions = authz::effective_permissions(role, &grant.permission_overrides);
            permissions
                .contains(&Permission::AgentUse)
                .then_some(ScopedAccount {
                    account,
                    permissions,
                })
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
pub async fn default_account(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
) -> ApiResult<Option<ScopedAccount>> {
    let active = user_preferences::Entity::find_by_id(scope.hh.user_id)
        .one(db)
        .await?
        .and_then(|p| p.active_account_id);
    let chosen = active
        .and_then(|id| scope.accounts.iter().find(|a| a.account.id == id))
        .or_else(|| scope.accounts.first());
    Ok(chosen.cloned())
}

// ---------- engine context ----------

pub async fn portfolio_snapshot(
    db: &impl ConnectionTrait,
    account: &accounts::Model,
    permissions: &[Permission],
) -> ApiResult<PortfolioSnapshot> {
    let v = valuation::load(db, account.id).await?;
    let keys: HashMap<Uuid, &str> = v
        .categories
        .iter()
        .map(|c| (c.id, c.key.as_str()))
        .collect();
    let instrument_ids: Vec<Uuid> = v
        .holdings
        .iter()
        .filter_map(|(h, _)| h.instrument_id)
        .collect();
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
            category_key: keys
                .get(&h.category_id)
                .map(|k| (*k).to_owned())
                .unwrap_or_default(),
            value: *value,
            change_pct_day: h
                .instrument_id
                .and_then(|i| v.prices.get(&i))
                .map(|q| q.change_pct_day),
        })
        .collect();
    let categories = v
        .allocation
        .categories
        .iter()
        .map(|c| CategorySnapshot {
            key: c.key.clone(),
            label: c.label.clone(),
            value: c.value,
            weight_pct: c.weight_pct,
            target_pct: c.target_pct,
            deviation_pts: c.deviation_pts,
            off_target: c.off_target,
        })
        .collect();
    Ok(PortfolioSnapshot {
        account_id: account.id,
        account_name: account.name.clone(),
        show_amounts: permissions.contains(&Permission::BalanceView),
        total: v.allocation.total,
        adherence_pct: v.allocation.adherence_pct,
        tolerance_pts: v.allocation.tolerance_pts,
        categories,
        holdings,
        quotes: v.prices.len(),
        quotes_as_of: v.prices.values().map(|q| q.as_of.with_timezone(&Utc)).max(),
    })
}

/// Instruments held (open holdings) in the given accounts.
pub async fn held_instruments(
    db: &impl ConnectionTrait,
    account_ids: Vec<Uuid>,
) -> ApiResult<Vec<holdings::Model>> {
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
pub async fn news_for(
    db: &impl ConnectionTrait,
    account_ids: Vec<Uuid>,
    limit: u64,
) -> ApiResult<Vec<NewsItem>> {
    let held: HashSet<Uuid> = held_instruments(db, account_ids)
        .await?
        .into_iter()
        .filter_map(|h| h.instrument_id)
        .collect();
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
            let mine: Vec<&article_impacts::Model> =
                impacts.iter().filter(|i| i.article_id == a.id).collect();
            let level = strongest_level(mine.iter().map(|i| i.level.as_str()));
            let direction = mine
                .first()
                .map(|i| i.direction.clone())
                .unwrap_or_else(|| "neutral".into());
            NewsItem {
                title: a.title,
                publisher: a.publisher,
                url: a.url,
                level: level.into(),
                direction,
                instruments: mine
                    .iter()
                    .filter_map(|i| names.get(&i.instrument_id).cloned())
                    .collect(),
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
    let news_accounts = portfolio
        .as_ref()
        .map(|p| vec![p.account_id])
        .unwrap_or_default();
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
    Ok(EngineContext {
        now: Utc::now(),
        person_name: scope.hh.person.display_name.clone(),
        autonomy: autonomy(settings),
        portfolio,
        memory,
        news,
    })
}

pub fn engine_label() -> &'static str {
    engine().model_label()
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
        ApiError::Validation(serde_json::json!({ field: [format!("`{s}` must be HH:MM")] }))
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
            ApiError::BadRequest(format!(
                "invalid `{field}`: expected RFC 3339 or YYYY-MM-DD"
            ))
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

    #[test]
    fn strongest_level_wins() {
        assert_eq!(
            strongest_level(["low", "high", "medium"].into_iter()),
            "high"
        );
        assert_eq!(strongest_level(std::iter::empty()), "low");
    }
}
