//! `/agent/wakes`: the calendar of the agent's wake-ups (7.10).
//!
//! Times are judged in the household's time zone (`agent_settings.timezone`, default `Europe/Rome`): with quiet
//! hours 22:00–07:00 a wake at `2026-12-07T22:30:00Z` (23:30 in Rome) is refused, and "per day" means the local
//! day there. Scheduled wakes of automations are created by [`super::jobs::run_due_wakes`]; an automation has at
//! most one pending wake (unique partial index), so creating a second one answers 409.
//!
//! `PATCH /agent/wakes/{id}` moves a pending wake (`scheduledAt`, also accepted as `scheduledFor`) or renames it
//! (`label`), with the same checks as creating one.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, Duration, FixedOffset, Utc};
use entity::{agent_settings, automations, wakes};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DbErr, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
    QueryOrder, Set, SqlErr, TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, OpenApi, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::shared::{self, AgentScope, fmt_time, validation};
use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/wakes", get(list).post(create))
        .route("/agent/wakes/{id}", axum::routing::patch(update).delete(cancel))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(paths(list, create, update, cancel), components(schemas(WakeDto, CreateWake, UpdateWake)))]
    struct Doc;
    Doc::openapi()
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentWake)]
pub struct WakeDto {
    pub id: Uuid,
    pub automation_id: Option<Uuid>,
    /// `scheduled` (REGOLA), `market`, `autonomous` (AGENTE) or `manual`.
    #[schema(example = "manual")]
    pub kind: String,
    pub label: String,
    pub scheduled_at: DateTime<FixedOffset>,
    /// `pending`, `running`, `done`, `skipped` or `cancelled`.
    #[schema(example = "pending")]
    pub status: String,
    /// Why the scheduler did not run a `skipped` wake: `paused`, `quiet_hours`, `daily_limit`, `budget`, `missed`,
    /// `automation_disabled`, `invalid_rule`, `no_person`, `no_access`, `stale` or `error`.
    pub skip_reason: Option<String>,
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
            skip_reason: w.skip_reason,
            created_at: w.created_at,
        }
    }
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct RangeQuery {
    /// RFC 3339 instant or `YYYY-MM-DD`; defaults to now.
    #[param(example = "2026-12-07")]
    pub from: Option<String>,
    /// RFC 3339 instant or `YYYY-MM-DD`, after `from` and at most 92 days later; defaults to `from` + 7 days.
    #[param(example = "2026-12-14")]
    pub to: Option<String>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreateAgentWake)]
pub struct CreateWake {
    #[validate(length(min = 1, max = 120, message = "Il nome deve avere da 1 a 120 caratteri"))]
    #[schema(min_length = 1, max_length = 120, example = "Controllo dopo la BCE")]
    pub label: String,
    /// In the future and outside the household's quiet hours.
    pub scheduled_at: DateTime<FixedOffset>,
    /// `manual` (default) or `scheduled` (needs `automationId`).
    #[schema(example = "manual")]
    pub kind: Option<String>,
    pub automation_id: Option<Uuid>,
}

/// Pass `label`, `scheduledAt` or both.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = UpdateAgentWake)]
pub struct UpdateWake {
    #[validate(length(min = 1, max = 120, message = "Il nome deve avere da 1 a 120 caratteri"))]
    #[schema(min_length = 1, max_length = 120)]
    pub label: Option<String>,
    /// Also accepted as `scheduledFor`. In the future and outside the household's quiet hours.
    #[serde(alias = "scheduledFor")]
    pub scheduled_at: Option<DateTime<FixedOffset>>,
}

/// Wakes in `[from, to)`; default from now for 7 days.
#[utoipa::path(
    get,
    path = "/agent/wakes",
    operation_id = "listAgentWakes",
    tag = "agent",
    security(("bearer" = [])),
    params(RangeQuery),
    responses(
        (status = 200, description = "Sveglie nell'intervallo, in ordine di orario", body = [WakeDto]),
        (status = 400, description = "Data non valida o intervallo vuoto o più lungo di 92 giorni", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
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
        return Err(ApiError::BadRequest("`to` deve essere successivo a `from`".into()));
    }
    if to - from > Duration::days(92) {
        return Err(ApiError::BadRequest("L'intervallo può coprire al massimo 92 giorni".into()));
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

/// Schedule a wake. It must fall outside quiet hours and within the daily limit of the household's time zone.
#[utoipa::path(
    post,
    path = "/agent/wakes",
    operation_id = "createAgentWake",
    tag = "agent",
    security(("bearer" = [])),
    request_body = CreateWake,
    responses(
        (status = 201, description = "Sveglia programmata", body = WakeDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Automazione non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Limite di sveglie del giorno raggiunto, o l'automazione ha già una sveglia in programma", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi, momento passato o nelle ore di silenzio", body = crate::openapi::ErrorResponse),
    )
)]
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
            return Err(validation("automationId", "Una sveglia programmata richiede la sua automazione"));
        }
        _ => return Err(validation("kind", "Usa `manual` o `scheduled`")),
    }
    ensure_future(req.scheduled_at)?;
    let scope = shared::scope(&state.db, &user).await?;
    if let Some(aid) = req.automation_id {
        ensure_automation_visible(&state.db, &scope, aid).await?;
    }
    let settings = shared::load_settings(&state.db, scope.household_id()).await?;
    let at = req.scheduled_at.with_timezone(&Utc);
    ensure_not_quiet(&settings, at)?;

    let txn = state.db.begin().await?;
    ensure_day_has_room(&txn, &scope, &settings, at, None).await?;
    let wake = wakes::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(scope.household_id()),
        automation_id: Set(req.automation_id),
        kind: Set(kind.into()),
        label: Set(req.label.trim().to_owned()),
        scheduled_at: Set(req.scheduled_at),
        status: Set("pending".into()),
        created_at: Set(Utc::now().into()),
        skip_reason: Set(None),
    }
    .insert(&txn)
    .await
    .map_err(pending_conflict)?;
    let dto = WakeDto::from(wake);
    shared::audit_household(&txn, &scope, None, "agent.wake_created", Some(dto.id), serde_json::to_value(&dto).ok())
        .await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Move or rename a pending wake. A wake that already ran, was skipped or cancelled is history: 409.
#[utoipa::path(
    patch,
    path = "/agent/wakes/{id}",
    operation_id = "updateAgentWake",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Sveglia")),
    request_body = UpdateWake,
    responses(
        (status = 200, description = "Sveglia spostata o rinominata", body = WakeDto),
        (status = 400, description = "Né `label` né `scheduledAt`", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Sveglia o automazione non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Sveglia non più in programma o limite di sveglie del giorno raggiunto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi, momento passato o nelle ore di silenzio", body = crate::openapi::ErrorResponse),
    )
)]
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateWake>,
) -> ApiResult<Json<WakeDto>> {
    req.validate()?;
    let label = req.label.as_deref().map(str::trim).filter(|l| !l.is_empty());
    if req.label.is_some() && label.is_none() {
        return Err(validation("label", "Il nome non può essere vuoto"));
    }
    if label.is_none() && req.scheduled_at.is_none() {
        return Err(ApiError::BadRequest("Indica almeno `label` o `scheduledAt`".into()));
    }
    let scope = shared::scope(&state.db, &user).await?;
    let wake = find_wake(&state.db, &scope, id).await?;
    if let Some(aid) = wake.automation_id {
        ensure_automation_visible(&state.db, &scope, aid).await?;
    }
    ensure_pending(&wake)?;

    let txn = state.db.begin().await?;
    let mut update =
        wakes::Entity::update_many().filter(wakes::Column::Id.eq(wake.id)).filter(wakes::Column::Status.eq("pending"));
    if let Some(at) = req.scheduled_at {
        ensure_future(at)?;
        let settings = shared::load_settings(&txn, scope.household_id()).await?;
        let utc = at.with_timezone(&Utc);
        ensure_not_quiet(&settings, utc)?;
        ensure_day_has_room(&txn, &scope, &settings, utc, Some(wake.id)).await?;
        update = update.col_expr(wakes::Column::ScheduledAt, Expr::value(at));
    }
    if let Some(label) = label {
        update = update.col_expr(wakes::Column::Label, Expr::value(label.to_owned()));
    }
    // Guarded on `pending`: the scheduler may have claimed the wake since it was read.
    if update.exec(&txn).await?.rows_affected != 1 {
        return Err(ApiError::Conflict("La sveglia è già partita".into()));
    }
    let saved = wakes::Entity::find_by_id(wake.id).one(&txn).await?.ok_or(ApiError::NotFound("wake"))?;
    let before = WakeDto::from(wake);
    let dto = WakeDto::from(saved);
    shared::audit_household(
        &txn,
        &scope,
        None,
        "agent.wake_updated",
        Some(dto.id),
        Some(serde_json::json!({
            "before": { "label": before.label, "scheduledAt": before.scheduled_at },
            "after": { "label": dto.label, "scheduledAt": dto.scheduled_at },
        })),
    )
    .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Cancel a pending wake. Wakes that already ran (or were skipped) are history: 409.
#[utoipa::path(
    delete,
    path = "/agent/wakes/{id}",
    operation_id = "cancelAgentWake",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Sveglia")),
    responses(
        (status = 204, description = "Sveglia annullata"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Sveglia non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "La sveglia non è più in programma", body = crate::openapi::ErrorResponse),
    )
)]
async fn cancel(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let scope = shared::scope(&state.db, &user).await?;
    let wake = find_wake(&state.db, &scope, id).await?;
    ensure_pending(&wake)?;
    let mut am = wake.into_active_model();
    am.status = Set("cancelled".into());
    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    shared::audit_household(&txn, &scope, None, "agent.wake_cancelled", Some(saved.id), None).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- checks shared by create and update ----------

async fn find_wake(db: &impl ConnectionTrait, scope: &AgentScope, id: Uuid) -> ApiResult<wakes::Model> {
    wakes::Entity::find_by_id(id)
        .filter(wakes::Column::HouseholdId.eq(scope.household_id()))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("wake"))
}

fn ensure_pending(wake: &wakes::Model) -> ApiResult<()> {
    let message = match wake.status.as_str() {
        "pending" => return Ok(()),
        "running" => "La sveglia è già partita",
        "done" => "La sveglia è già stata eseguita",
        "skipped" => "La sveglia è stata saltata",
        "cancelled" => "La sveglia è stata annullata",
        _ => "La sveglia non è più in programma",
    };
    Err(ApiError::Conflict(message.into()))
}

fn ensure_future(at: DateTime<FixedOffset>) -> ApiResult<()> {
    if at <= Utc::now() { Err(validation("scheduledAt", "Scegli un momento nel futuro")) } else { Ok(()) }
}

/// The automation exists in the household and the caller may use the agent on its account; 404 otherwise.
async fn ensure_automation_visible(db: &impl ConnectionTrait, scope: &AgentScope, id: Uuid) -> ApiResult<()> {
    automations::Entity::find_by_id(id)
        .filter(automations::Column::HouseholdId.eq(scope.household_id()))
        .one(db)
        .await?
        .filter(|a| scope.sees(a.account_id))
        .ok_or(ApiError::NotFound("automation"))?;
    Ok(())
}

fn ensure_not_quiet(settings: &agent_settings::Model, at: DateTime<Utc>) -> ApiResult<()> {
    let tz = shared::household_tz(settings);
    if shared::in_quiet_hours(at.with_timezone(&tz).time(), settings.quiet_from, settings.quiet_to) {
        return Err(validation(
            "scheduledAt",
            format!(
                "Cade nelle ore di silenzio {}–{} ({})",
                fmt_time(settings.quiet_from),
                fmt_time(settings.quiet_to),
                tz.name()
            ),
        ));
    }
    Ok(())
}

/// The local day of `at` still has room under `max_wakes_per_day` (not counting `except`, the wake being moved).
async fn ensure_day_has_room(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    settings: &agent_settings::Model,
    at: DateTime<Utc>,
    except: Option<Uuid>,
) -> ApiResult<()> {
    let (day_start, day_end) = shared::local_day_bounds(at, shared::household_tz(settings));
    let mut query = wakes::Entity::find()
        .filter(wakes::Column::HouseholdId.eq(scope.household_id()))
        .filter(wakes::Column::Status.is_in(["pending", "running", "done"]))
        .filter(wakes::Column::ScheduledAt.gte(day_start))
        .filter(wakes::Column::ScheduledAt.lt(day_end));
    if let Some(id) = except {
        query = query.filter(wakes::Column::Id.ne(id));
    }
    if query.count(db).await? >= settings.max_wakes_per_day.max(0) as u64 {
        return Err(ApiError::Conflict(format!(
            "Hai già raggiunto il limite di {} sveglie al giorno",
            settings.max_wakes_per_day
        )));
    }
    Ok(())
}

/// A second pending wake for the same automation hits `wakes_one_pending_per_automation_key`: 409.
fn pending_conflict(e: DbErr) -> ApiError {
    match e.sql_err() {
        Some(SqlErr::UniqueConstraintViolation(_)) => {
            ApiError::Conflict("Questa automazione ha già una sveglia in programma".into())
        }
        _ => e.into(),
    }
}
