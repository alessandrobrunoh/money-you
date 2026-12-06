//! `/agent/wakes`: the calendar of the agent's wake-ups (7.10).
//!
//! Times are judged in the offset of the submitted timestamp (the client's local time): a wake at
//! `2026-12-07T23:30:00+01:00` falls in quiet hours 22:00–07:00, and "per day" means that local day.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{delete, get},
};
use chrono::{DateTime, Duration, FixedOffset, Utc};
use entity::{automations, wakes};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
    QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{
    settings::local_day_bounds,
    shared::{self, fmt_time, validation},
};
use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/wakes", get(list).post(create))
        .route("/agent/wakes/{id}", delete(cancel))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WakeDto {
    pub id: Uuid,
    pub automation_id: Option<Uuid>,
    /// `scheduled` (REGOLA), `market`, `autonomous` (AGENTE) or `manual`.
    pub kind: String,
    pub label: String,
    pub scheduled_at: DateTime<FixedOffset>,
    pub status: String,
    pub created_at: DateTime<FixedOffset>,
}

impl From<wakes::Model> for WakeDto {
    fn from(w: wakes::Model) -> Self {
        Self {
            id: w.id,
            automation_id: w.automation_id,
            kind: w.kind,
            label: w.label,
            scheduled_at: w.scheduled_at,
            status: w.status,
            created_at: w.created_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct RangeQuery {
    pub from: Option<String>,
    pub to: Option<String>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateWake {
    #[validate(length(min = 1, max = 120))]
    pub label: String,
    pub scheduled_at: DateTime<FixedOffset>,
    /// `manual` (default) or `scheduled` (needs `automationId`).
    pub kind: Option<String>,
    pub automation_id: Option<Uuid>,
}

/// Wakes in `[from, to)`; default from now for 7 days.
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<RangeQuery>,
) -> ApiResult<Json<Vec<WakeDto>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let from = match &q.from {
        Some(s) => shared::parse_instant("from", s)?.with_timezone(&Utc),
        None => Utc::now(),
    };
    let to = match &q.to {
        Some(s) => shared::parse_instant("to", s)?.with_timezone(&Utc),
        None => from + Duration::days(7),
    };
    if to <= from {
        return Err(ApiError::BadRequest("`to` must be after `from`".into()));
    }
    if to - from > Duration::days(92) {
        return Err(ApiError::BadRequest("range is limited to 92 days".into()));
    }
    let rows = wakes::Entity::find()
        .filter(wakes::Column::HouseholdId.eq(scope.household_id()))
        .filter(wakes::Column::ScheduledAt.gte(from))
        .filter(wakes::Column::ScheduledAt.lt(to))
        .order_by_asc(wakes::Column::ScheduledAt)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateWake>,
) -> ApiResult<(StatusCode, Json<WakeDto>)> {
    req.validate()?;
    let kind = req.kind.as_deref().unwrap_or("manual");
    match (kind, req.automation_id) {
        ("manual", _) => {}
        ("scheduled", Some(_)) => {}
        ("scheduled", None) => {
            return Err(validation(
                "automationId",
                "a scheduled wake needs its automation",
            ));
        }
        _ => return Err(validation("kind", "must be `manual` or `scheduled`")),
    }
    if req.scheduled_at <= Utc::now() {
        return Err(validation("scheduledAt", "must be in the future"));
    }
    let scope = shared::scope(&state.db, &user).await?;
    if let Some(aid) = req.automation_id {
        automations::Entity::find_by_id(aid)
            .filter(automations::Column::HouseholdId.eq(scope.household_id()))
            .one(&state.db)
            .await?
            .filter(|a| scope.sees(a.account_id))
            .ok_or(ApiError::NotFound("automation"))?;
    }
    let settings = shared::load_settings(&state.db, scope.household_id()).await?;
    if shared::in_quiet_hours(
        req.scheduled_at.time(),
        settings.quiet_from,
        settings.quiet_to,
    ) {
        return Err(validation(
            "scheduledAt",
            format!(
                "falls in quiet hours {}–{}",
                fmt_time(settings.quiet_from),
                fmt_time(settings.quiet_to)
            ),
        ));
    }

    let txn = state.db.begin().await?;
    let (day_start, day_end) = local_day_bounds(req.scheduled_at);
    let that_day = wakes::Entity::find()
        .filter(wakes::Column::HouseholdId.eq(scope.household_id()))
        .filter(wakes::Column::Status.is_in(["pending", "running", "done"]))
        .filter(wakes::Column::ScheduledAt.gte(day_start))
        .filter(wakes::Column::ScheduledAt.lt(day_end))
        .count(&txn)
        .await?;
    if that_day >= settings.max_wakes_per_day.max(0) as u64 {
        return Err(ApiError::Conflict(format!(
            "max {} wakes per day already reached",
            settings.max_wakes_per_day
        )));
    }
    let wake = wakes::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(scope.household_id()),
        automation_id: Set(req.automation_id),
        kind: Set(kind.into()),
        label: Set(req.label.trim().to_owned()),
        scheduled_at: Set(req.scheduled_at),
        status: Set("pending".into()),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    let dto = WakeDto::from(wake);
    shared::audit_household(
        &txn,
        &scope,
        None,
        "agent.wake_created",
        Some(dto.id),
        serde_json::to_value(&dto).ok(),
    )
    .await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Cancel a pending wake. Wakes that already ran (or were skipped) are history: 409.
async fn cancel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let scope = shared::scope(&state.db, &user).await?;
    let wake = wakes::Entity::find_by_id(id)
        .filter(wakes::Column::HouseholdId.eq(scope.household_id()))
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("wake"))?;
    if wake.status != "pending" {
        return Err(ApiError::Conflict(format!("wake is {}", wake.status)));
    }
    let mut am = wake.into_active_model();
    am.status = Set("cancelled".into());
    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    shared::audit_household(
        &txn,
        &scope,
        None,
        "agent.wake_cancelled",
        Some(saved.id),
        None,
    )
    .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
