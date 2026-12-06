//! `/agent/settings`, `/agent/pause`, `/agent/resume`, `/agent/hub`, `/agent/usage`.

use axum::{
    Json, Router,
    extract::{Query, State},
    routing::{get, post},
};
use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};
use entity::{agent_runs, agent_settings, ai_usage, automations, reports, suggestions, wakes};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
    QueryOrder, Set, TransactionTrait, sea_query::Condition,
};
use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

use super::shared::{self, AgentScope, fmt_time, parse_time, validation};
use crate::{
    auth::AuthUser,
    domain::{month, valuation::pct},
    error::ApiResult,
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/settings", get(get_settings).put(put_settings))
        .route("/agent/pause", post(pause))
        .route("/agent/resume", post(resume))
        .route("/agent/hub", get(hub))
        .route("/agent/usage", get(usage))
}

// ---------- DTOs ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsDto {
    pub monthly_budget_eur: Decimal,
    pub max_wakes_per_day: i32,
    pub quiet_from: String,
    pub quiet_to: String,
    pub autonomy: String,
    pub paused: bool,
    pub paused_until: Option<DateTime<FixedOffset>>,
    pub updated_at: DateTime<FixedOffset>,
}

impl From<&agent_settings::Model> for SettingsDto {
    fn from(s: &agent_settings::Model) -> Self {
        Self {
            monthly_budget_eur: s.monthly_budget_eur,
            max_wakes_per_day: s.max_wakes_per_day,
            quiet_from: fmt_time(s.quiet_from),
            quiet_to: fmt_time(s.quiet_to),
            autonomy: s.autonomy.clone(),
            paused: shared::is_paused(s),
            paused_until: s.paused_until,
            updated_at: s.updated_at,
        }
    }
}

/// `Some(None)` for an explicit `null`, `None` when the field is absent.
fn nullable<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// Partial update: absent fields keep their value.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateSettings {
    pub monthly_budget_eur: Option<Decimal>,
    pub max_wakes_per_day: Option<i32>,
    pub quiet_from: Option<String>,
    pub quiet_to: Option<String>,
    pub autonomy: Option<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub paused_until: Option<Option<DateTime<FixedOffset>>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PauseRequest {
    pub until: Option<DateTime<FixedOffset>>,
    pub hours: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubQuery {
    /// The client's UTC offset in minutes (e.g. 60 for CET), used for "today" and quiet hours.
    pub tz_offset_minutes: Option<i32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeBrief {
    pub id: Uuid,
    pub label: String,
    pub kind: String,
    pub scheduled_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunBrief {
    pub id: Uuid,
    pub trigger_label: String,
    pub status: String,
    pub started_at: DateTime<FixedOffset>,
    pub conclusion: Option<String>,
    pub cost_eur: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetDto {
    pub spent_eur: Decimal,
    pub limit_eur: Decimal,
    pub pct: Decimal,
    pub calls: i32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationBrief {
    pub id: Uuid,
    pub name: String,
    pub enabled: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubDto {
    /// `active`, `paused` or `quiet` (inside quiet hours).
    pub status: &'static str,
    pub paused_until: Option<DateTime<FixedOffset>>,
    pub autonomy: String,
    pub next_wake: Option<WakeBrief>,
    pub last_run: Option<RunBrief>,
    pub wakes_today: u64,
    pub max_wakes_per_day: i32,
    pub unread_reports: u64,
    pub open_suggestions: u64,
    pub budget: BudgetDto,
    pub automations: Vec<AutomationBrief>,
    pub model: &'static str,
}

#[derive(Debug, Deserialize)]
pub struct UsageQuery {
    pub months: Option<u32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageMonth {
    /// `YYYY-MM`.
    pub month: String,
    pub cost_eur: Decimal,
    pub calls: i32,
    pub budget_eur: Decimal,
    pub pct: Decimal,
}

// ---------- handlers ----------

async fn get_settings(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<SettingsDto>> {
    let scope = shared::scope(&state.db, &user).await?;
    let s = shared::load_settings(&state.db, scope.household_id()).await?;
    Ok(Json((&s).into()))
}

/// Configuration is for household admins ("la configurazione solo il titolare").
async fn put_settings(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<UpdateSettings>,
) -> ApiResult<Json<SettingsDto>> {
    let scope = shared::scope(&state.db, &user).await?;
    scope.require_admin()?;
    let current = shared::load_settings(&state.db, scope.household_id()).await?;
    let mut am = current.clone().into_active_model();
    if let Some(b) = req.monthly_budget_eur {
        if b < Decimal::ZERO || b > Decimal::from(1000) {
            return Err(validation("monthlyBudgetEur", "must be between 0 and 1000"));
        }
        am.monthly_budget_eur = Set(b);
    }
    if let Some(n) = req.max_wakes_per_day {
        if !(1..=48).contains(&n) {
            return Err(validation("maxWakesPerDay", "must be between 1 and 48"));
        }
        am.max_wakes_per_day = Set(n);
    }
    if let Some(t) = &req.quiet_from {
        am.quiet_from = Set(parse_time("quietFrom", t)?);
    }
    if let Some(t) = &req.quiet_to {
        am.quiet_to = Set(parse_time("quietTo", t)?);
    }
    if let Some(a) = &req.autonomy {
        if !matches!(a.as_str(), "observe" | "propose") {
            return Err(validation("autonomy", "must be `observe` or `propose`"));
        }
        am.autonomy = Set(a.clone());
    }
    if let Some(p) = req.paused_until {
        am.paused_until = Set(p);
    }
    am.updated_at = Set(Utc::now().into());

    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    let after = SettingsDto::from(&saved);
    shared::audit_household(
        &txn,
        &scope,
        None,
        "agent.settings_updated",
        None,
        serde_json::to_value(&after).ok(),
    )
    .await?;
    txn.commit().await?;
    Ok(Json(after))
}

/// Any member may pause the agent (it only reduces what it does). Without `until`/`hours` it stays paused
/// until someone resumes it.
async fn pause(
    State(state): State<AppState>,
    user: AuthUser,
    req: Option<Json<PauseRequest>>,
) -> ApiResult<Json<SettingsDto>> {
    let req = req.map(|Json(r)| r).unwrap_or_default();
    let scope = shared::scope(&state.db, &user).await?;
    let until: DateTime<FixedOffset> = match (req.until, req.hours) {
        (Some(_), Some(_)) => return Err(validation("until", "pass either `until` or `hours`")),
        (Some(u), None) if u <= Utc::now() => {
            return Err(validation("until", "must be in the future"));
        }
        (Some(u), None) => u,
        (None, Some(h)) if !(1..=24 * 90).contains(&h) => {
            return Err(validation("hours", "must be between 1 and 2160"));
        }
        (None, Some(h)) => (Utc::now() + Duration::hours(h)).into(),
        (None, None) => Utc
            .with_ymd_and_hms(9999, 12, 31, 0, 0, 0)
            .single()
            .unwrap_or_else(Utc::now)
            .into(),
    };
    set_pause(&state, &scope, Some(until), "agent.paused").await
}

async fn resume(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<SettingsDto>> {
    let scope = shared::scope(&state.db, &user).await?;
    set_pause(&state, &scope, None, "agent.resumed").await
}

async fn set_pause(
    state: &AppState,
    scope: &AgentScope,
    until: Option<DateTime<FixedOffset>>,
    action: &str,
) -> ApiResult<Json<SettingsDto>> {
    let current = shared::load_settings(&state.db, scope.household_id()).await?;
    let mut am = current.into_active_model();
    am.paused_until = Set(until);
    am.updated_at = Set(Utc::now().into());
    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    shared::audit_household(
        &txn,
        scope,
        None,
        action,
        None,
        Some(serde_json::json!({ "pausedUntil": until })),
    )
    .await?;
    txn.commit().await?;
    Ok(Json((&saved).into()))
}

async fn hub(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<HubQuery>,
) -> ApiResult<Json<HubDto>> {
    let db = &state.db;
    let scope = shared::scope(db, &user).await?;
    let hid = scope.household_id();
    let s = shared::load_settings(db, hid).await?;
    let offset = FixedOffset::east_opt(q.tz_offset_minutes.unwrap_or(0).clamp(-720, 840) * 60)
        .unwrap_or_else(|| FixedOffset::east_opt(0).expect("zero offset"));
    let now = Utc::now();
    let local = now.with_timezone(&offset);

    let status = if shared::is_paused(&s) {
        "paused"
    } else if shared::in_quiet_hours(local.time(), s.quiet_from, s.quiet_to) {
        "quiet"
    } else {
        "active"
    };

    let next_wake = wakes::Entity::find()
        .filter(wakes::Column::HouseholdId.eq(hid))
        .filter(wakes::Column::Status.eq("pending"))
        .filter(wakes::Column::ScheduledAt.gte(now))
        .order_by_asc(wakes::Column::ScheduledAt)
        .one(db)
        .await?
        .map(|w| WakeBrief {
            id: w.id,
            label: w.label,
            kind: w.kind,
            scheduled_at: w.scheduled_at,
        });

    let last_run = agent_runs::Entity::find()
        .filter(agent_runs::Column::HouseholdId.eq(hid))
        .filter(
            Condition::any()
                .add(agent_runs::Column::OnBehalfOf.is_null())
                .add(agent_runs::Column::OnBehalfOf.eq(scope.person_id())),
        )
        .order_by_desc(agent_runs::Column::StartedAt)
        .one(db)
        .await?
        .map(|r| RunBrief {
            id: r.id,
            trigger_label: r.trigger_label,
            status: r.status,
            started_at: r.started_at,
            conclusion: r.conclusion,
            cost_eur: r.cost_eur,
        });

    let (day_start, day_end) = local_day_bounds(local);
    let wakes_today = wakes::Entity::find()
        .filter(wakes::Column::HouseholdId.eq(hid))
        .filter(wakes::Column::Status.is_in(["pending", "running", "done"]))
        .filter(wakes::Column::ScheduledAt.gte(day_start))
        .filter(wakes::Column::ScheduledAt.lt(day_end))
        .count(db)
        .await?;

    let unread_reports = reports::Entity::find()
        .filter(reports::Column::HouseholdId.eq(hid))
        .filter(reports::Column::ReadAt.is_null())
        .filter(scope.visible_condition(reports::Column::AccountId))
        .count(db)
        .await?;
    let open_suggestions = suggestions::Entity::find()
        .filter(suggestions::Column::HouseholdId.eq(hid))
        .filter(suggestions::Column::Status.eq("open"))
        .filter(scope.visible_condition(suggestions::Column::AccountId))
        .count(db)
        .await?;

    let (spent, calls) = shared::month_usage(db, hid).await?;
    let automations = automations::Entity::find()
        .filter(automations::Column::HouseholdId.eq(hid))
        .filter(scope.visible_condition(automations::Column::AccountId))
        .order_by_asc(automations::Column::CreatedAt)
        .all(db)
        .await?
        .into_iter()
        .map(|a| AutomationBrief {
            id: a.id,
            name: a.name,
            enabled: a.enabled,
        })
        .collect();

    Ok(Json(HubDto {
        status,
        paused_until: s.paused_until.filter(|_| shared::is_paused(&s)),
        autonomy: s.autonomy.clone(),
        next_wake,
        last_run,
        wakes_today,
        max_wakes_per_day: s.max_wakes_per_day,
        unread_reports,
        open_suggestions,
        budget: budget(spent, s.monthly_budget_eur, calls),
        automations,
        model: shared::engine_label(),
    }))
}

fn budget(spent: Decimal, limit: Decimal, calls: i32) -> BudgetDto {
    BudgetDto {
        spent_eur: spent,
        limit_eur: limit,
        pct: pct(crate::domain::valuation::share_pct(spent, limit)),
        calls,
    }
}

/// Midnight-to-midnight of the local day containing `local`, as UTC instants.
pub fn local_day_bounds(local: DateTime<FixedOffset>) -> (DateTime<Utc>, DateTime<Utc>) {
    let midnight = local.date_naive().and_hms_opt(0, 0, 0).unwrap_or_default();
    let start = local
        .offset()
        .from_local_datetime(&midnight)
        .single()
        .map_or_else(Utc::now, |d| d.with_timezone(&Utc));
    (start, start + Duration::days(1))
}

async fn usage(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<UsageQuery>,
) -> ApiResult<Json<Vec<UsageMonth>>> {
    let months = q.months.unwrap_or(6);
    if !(1..=24).contains(&months) {
        return Err(validation("months", "must be between 1 and 24"));
    }
    let scope = shared::scope(&state.db, &user).await?;
    let s = shared::load_settings(&state.db, scope.household_id()).await?;
    let current = month::current();
    let first = month::add(current, -(months as i32 - 1));
    let rows = ai_usage::Entity::find()
        .filter(ai_usage::Column::HouseholdId.eq(scope.household_id()))
        .filter(ai_usage::Column::Month.gte(first))
        .all(&state.db)
        .await?;
    let out = (0..months as i32)
        .map(|i| {
            let m = month::add(first, i);
            let row = rows.iter().find(|r| r.month == m);
            let cost = row.map_or(Decimal::ZERO, |r| r.cost_eur);
            UsageMonth {
                month: m.format("%Y-%m").to_string(),
                cost_eur: cost,
                calls: row.map_or(0, |r| r.calls),
                budget_eur: s.monthly_budget_eur,
                pct: pct(crate::domain::valuation::share_pct(
                    cost,
                    s.monthly_budget_eur,
                )),
            }
        })
        .collect();
    Ok(Json(out))
}
