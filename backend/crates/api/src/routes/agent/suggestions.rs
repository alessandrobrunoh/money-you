//! `/agent/suggestions` (7.8 carte azione, risposte chat): everything dispositive the agent wants is a proposal
//! (D9). Applying one records the person's decision and tells them what to do next; it never executes anything
//! and never moves money (D2).

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::suggestions;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, OpenApi, ToSchema};
use uuid::Uuid;

use super::shared::{self, AgentScope, validation};
use crate::{
    audit,
    auth::AuthUser,
    authz::{self, Permission},
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/suggestions", get(list))
        .route("/agent/suggestions/{id}/ignore", post(ignore))
        .route("/agent/suggestions/{id}/apply", post(apply))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(paths(list, ignore, apply), components(schemas(SuggestionDto, NextStep, ApplyResponse, IgnoreRequest)))]
    struct Doc;
    Doc::openapi()
}

/// A proposal from the agent (D9): applying it never executes anything.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentSuggestion)]
pub struct SuggestionDto {
    pub id: Uuid,
    /// `null` for household-wide proposals.
    pub account_id: Option<Uuid>,
    pub run_id: Option<Uuid>,
    /// `rebalance`, `pause_category_buys`, `move_contribution`, `target_change`, `sync_connection`,
    /// `cash_options`…
    #[schema(example = "rebalance")]
    pub kind: String,
    pub title: String,
    pub body: String,
    /// Kind-specific details of the proposal.
    #[schema(value_type = Object)]
    pub payload: Value,
    /// `open`, `ignored`, `applied` or `expired`.
    #[schema(example = "open")]
    pub status: String,
    pub resolved_by: Option<Uuid>,
    pub resolved_at: Option<DateTime<FixedOffset>>,
    /// Until then the agent does not propose this kind again on this account.
    pub ignored_until: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
}

impl From<suggestions::Model> for SuggestionDto {
    fn from(s: suggestions::Model) -> Self {
        Self {
            ignored_until: s.ignored_until,
            id: s.id,
            account_id: s.account_id,
            run_id: s.run_id,
            kind: s.kind,
            title: s.title,
            body: s.body,
            payload: s.payload,
            status: s.status,
            resolved_by: s.resolved_by,
            resolved_at: s.resolved_at,
            created_at: s.created_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentSuggestionNextStep)]
pub struct NextStep {
    pub title: String,
    pub description: String,
    /// App route where the person completes the change.
    #[schema(example = "/plans/rebalance")]
    pub link: String,
}

/// The recorded decision and where the person makes the change themselves.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentSuggestionApplied)]
pub struct ApplyResponse {
    pub suggestion: SuggestionDto,
    pub next_step: NextStep,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// `open`, `ignored`, `applied` or `expired`.
    #[param(example = "open")]
    pub status: Option<String>,
}

#[derive(Debug, Default, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = IgnoreAgentSuggestion)]
pub struct IgnoreRequest {
    /// `month` ("non te lo ripropongo questo mese": until the 1st of next month, household time) or `forever`.
    /// Absent: dismiss this card only; the agent may propose the same kind again.
    #[schema(example = "month")]
    pub snooze: Option<String>,
}

/// "Forever" as a timestamp the column can hold.
fn forever() -> DateTime<FixedOffset> {
    chrono::TimeZone::with_ymd_and_hms(&Utc, 9999, 12, 31, 0, 0, 0).single().unwrap_or_else(Utc::now).fixed_offset()
}

const STATUSES: &[&str] = &["open", "ignored", "applied", "expired"];

/// The proposals the caller sees, newest first.
#[utoipa::path(
    get,
    path = "/agent/suggestions",
    operation_id = "listAgentSuggestions",
    tag = "agent",
    security(("bearer" = [])),
    params(ListQuery),
    responses(
        (status = 200, description = "Proposte dell'agente", body = [SuggestionDto]),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Stato non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<SuggestionDto>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let mut query = suggestions::Entity::find()
        .filter(suggestions::Column::HouseholdId.eq(scope.household_id()))
        .filter(scope.visible_condition(suggestions::Column::AccountId));
    if let Some(status) = &q.status {
        if !STATUSES.contains(&status.as_str()) {
            return Err(validation("status", "Usa `open`, `ignored`, `applied` o `expired`"));
        }
        query = query.filter(suggestions::Column::Status.eq(status.as_str()));
    }
    let rows = query.order_by_desc(suggestions::Column::CreatedAt).all(&state.db).await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

async fn find(db: &impl ConnectionTrait, scope: &AgentScope, id: Uuid) -> ApiResult<suggestions::Model> {
    suggestions::Entity::find_by_id(id)
        .filter(suggestions::Column::HouseholdId.eq(scope.household_id()))
        .one(db)
        .await?
        .filter(|s| scope.sees(s.account_id))
        .ok_or(ApiError::NotFound("suggestion"))
}

fn ensure_open(s: &suggestions::Model) -> ApiResult<()> {
    let message = match s.status.as_str() {
        "open" => return Ok(()),
        "ignored" => "La proposta è già stata ignorata",
        "applied" => "La proposta è già stata applicata",
        "expired" => "La proposta è scaduta",
        _ => "La proposta non è più aperta",
    };
    Err(ApiError::Conflict(message.into()))
}

/// "Ignora": anyone who may use the agent on the account can dismiss a proposal, optionally snoozing the kind.
/// The body is optional.
#[utoipa::path(
    post,
    path = "/agent/suggestions/{id}/ignore",
    operation_id = "ignoreAgentSuggestion",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Proposta")),
    request_body = Option<IgnoreRequest>,
    responses(
        (status = 200, description = "Proposta ignorata", body = SuggestionDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Proposta non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "La proposta non è più aperta", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Rinvio non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn ignore(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    body: Option<Json<IgnoreRequest>>,
) -> ApiResult<Json<SuggestionDto>> {
    let req = body.map(|Json(r)| r).unwrap_or_default();
    let scope = shared::scope(&state.db, &user).await?;
    let until = match req.snooze.as_deref() {
        None => None,
        Some("month") => {
            let settings = shared::load_settings(&state.db, scope.household_id()).await?;
            Some(shared::start_of_next_month(Utc::now(), shared::household_tz(&settings)).fixed_offset())
        }
        Some("forever") => Some(forever()),
        Some(_) => return Err(validation("snooze", "Usa `month` o `forever`")),
    };
    let s = find(&state.db, &scope, id).await?;
    ensure_open(&s)?;
    let account_id = s.account_id;
    let mut am = s.into_active_model();
    am.status = Set("ignored".into());
    am.resolved_by = Set(Some(scope.person_id()));
    am.resolved_at = Set(Some(Utc::now().into()));
    am.ignored_until = Set(until);
    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    shared::audit_household(
        &txn,
        &scope,
        account_id,
        "agent.suggestion_ignored",
        Some(saved.id),
        Some(serde_json::json!({ "snooze": req.snooze, "ignoredUntil": until })),
    )
    .await?;
    txn.commit().await?;
    Ok(Json(saved.into()))
}

/// "Applica": needs `agent.approve` on the suggestion's account (household admin for household-wide ones) and a
/// recent strong authentication. Records the decision and returns where to make the change.
#[utoipa::path(
    post,
    path = "/agent/suggestions/{id}/apply",
    operation_id = "applyAgentSuggestion",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Proposta")),
    responses(
        (status = 200, description = "Decisione registrata, con il passo successivo", body = ApplyResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `agent.approve` mancante, non titolare (proposte di famiglia) o `strong_auth_required`: serve `POST /auth/strong-auth`", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Proposta non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Proposta non più aperta o conto chiuso", body = crate::openapi::ErrorResponse),
    )
)]
async fn apply(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<ApplyResponse>> {
    let scope = shared::scope(&state.db, &user).await?;
    let s = find(&state.db, &scope, id).await?;
    let account_ctx = match s.account_id {
        Some(account_id) => {
            let ctx = authz::account(&state.db, &user, account_id).await?;
            ctx.require(Permission::AgentApprove)?;
            ctx.require_writable()?;
            Some(ctx)
        }
        None => {
            scope.require_admin()?;
            None
        }
    };
    user.require_strong_auth()?;
    ensure_open(&s)?;

    let next_step = next_step(&s);
    let before = SuggestionDto::from(s.clone());
    let mut am = s.into_active_model();
    am.status = Set("applied".into());
    am.resolved_by = Set(Some(scope.person_id()));
    am.resolved_at = Set(Some(Utc::now().into()));

    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    let dto = SuggestionDto::from(saved);
    let after = serde_json::json!({ "status": dto.status, "strongAuth": true, "nextStep": next_step.link });
    match &account_ctx {
        Some(ctx) => {
            audit::Event::on(ctx, "agent.suggestion_applied", Some(dto.id))
                .before(&before)
                .after(after)
                .record(&txn)
                .await?
        }
        None => {
            shared::audit_household(&txn, &scope, None, "agent.suggestion_applied", Some(dto.id), Some(after)).await?
        }
    }
    txn.commit().await?;
    Ok(Json(ApplyResponse { suggestion: dto, next_step }))
}

/// Where the person completes an applied proposal. Nothing is executed for them.
fn next_step(s: &suggestions::Model) -> NextStep {
    let (title, description, link) = match s.kind.as_str() {
        "rebalance" => (
            "Apri Ribilancia",
            "Indirizza i prossimi versamenti come proposto, poi registra i movimenti che fai.",
            "/plans/rebalance",
        ),
        "pause_category_buys" | "move_contribution" => (
            "Modifica il piano",
            "Crea una bozza del piano con questa modifica e falla approvare dai titolari.",
            "/plans",
        ),
        "target_change" => (
            "Rivedi i target",
            "Prepara i nuovi target in una bozza del piano: diventano attivi solo dopo l'approvazione.",
            "/plans/targets",
        ),
        "sync_connection" => ("Aggiorna i collegamenti", "Riallinea i dati della piattaforma.", "/connections"),
        "cash_options" => ("Valuta la liquidità", "Confronta le opzioni e registra la scelta che fai.", "/plans"),
        _ => ("Completa la modifica", "Fai tu l'operazione e registrala nell'app.", "/agent"),
    };
    let link = match (s.kind.as_str(), s.account_id) {
        ("rebalance", Some(id)) => format!("{link}?account={id}"),
        _ => link.to_owned(),
    };
    NextStep { title: title.into(), description: description.into(), link }
}
