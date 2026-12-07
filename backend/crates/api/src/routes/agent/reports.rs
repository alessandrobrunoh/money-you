//! `/agent/reports` (7.5–7.8) and `/agent/predictions` (7.6, 7.7, 7.12).

use std::collections::HashSet;

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{predictions, reports};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, OpenApi, ToSchema};
use uuid::Uuid;

use super::shared::{self, AgentScope, validation};
use crate::{
    auth::AuthUser,
    domain::valuation::{pct, share_pct},
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/reports", get(list))
        .route("/agent/reports/{id}", get(detail))
        .route("/agent/reports/{id}/read", post(mark_read))
        .route("/agent/predictions", get(list_predictions))
        .route("/agent/predictions/{id}/outcome", post(set_outcome))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(list, detail, mark_read, list_predictions, set_outcome),
        components(schemas(ReportSummary, ReportDetail, PredictionDto, Accuracy, PredictionsDto, OutcomeRequest))
    )]
    struct Doc;
    Doc::openapi()
}

const KINDS: &[&str] = &["morning", "weekly", "special", "briefing"];

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentReport)]
pub struct ReportSummary {
    pub id: Uuid,
    /// `morning`, `weekly`, `special` or `briefing`.
    #[schema(example = "morning")]
    pub kind: String,
    /// Progressive number within the kind.
    pub number: i32,
    pub title: String,
    pub account_id: Option<Uuid>,
    pub run_id: Option<Uuid>,
    pub period_start: Option<NaiveDate>,
    pub period_end: Option<NaiveDate>,
    pub read: bool,
    pub read_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
}

impl From<&reports::Model> for ReportSummary {
    fn from(r: &reports::Model) -> Self {
        Self {
            id: r.id,
            kind: r.kind.clone(),
            number: r.number,
            title: r.title.clone(),
            account_id: r.account_id,
            run_id: r.run_id,
            period_start: r.period_start,
            period_end: r.period_end,
            read: r.read_at.is_some(),
            read_at: r.read_at,
            created_at: r.created_at,
        }
    }
}

/// A report with its content and the predictions it made.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentReportDetail)]
pub struct ReportDetail {
    #[serde(flatten)]
    pub report: ReportSummary,
    /// The report's sections, as the engine wrote them.
    #[schema(value_type = Object)]
    pub body: Value,
    pub predictions: Vec<PredictionDto>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentPrediction)]
pub struct PredictionDto {
    pub id: Uuid,
    pub report_id: Option<Uuid>,
    pub statement: String,
    /// 0–1.
    pub confidence: Decimal,
    pub check_by: NaiveDate,
    /// `pending`, `right` or `wrong`.
    #[schema(example = "pending")]
    pub outcome: String,
    pub checked_at: Option<DateTime<FixedOffset>>,
}

impl From<predictions::Model> for PredictionDto {
    fn from(p: predictions::Model) -> Self {
        Self {
            id: p.id,
            report_id: p.report_id,
            statement: p.statement,
            confidence: p.confidence,
            check_by: p.check_by,
            outcome: p.outcome,
            checked_at: p.checked_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentPredictionAccuracy)]
pub struct Accuracy {
    pub right: usize,
    pub wrong: usize,
    pub pending: usize,
    /// `right / (right + wrong) × 100`; `null` before any prediction is checked.
    pub pct: Option<Decimal>,
}

/// Predictions with the agent's track record over all the visible ones.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentPredictions)]
pub struct PredictionsDto {
    pub items: Vec<PredictionDto>,
    pub accuracy: Accuracy,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ReportsQuery {
    /// `morning`, `weekly`, `special` or `briefing`.
    #[param(example = "weekly")]
    pub kind: Option<String>,
    /// 1–200 (default 50).
    #[param(minimum = 1, maximum = 200)]
    pub limit: Option<u64>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PredictionsQuery {
    /// `pending`, `right` or `wrong`; the accuracy always counts every visible prediction.
    #[param(example = "pending")]
    pub outcome: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
#[schema(as = AgentPredictionOutcome)]
pub struct OutcomeRequest {
    /// `right` or `wrong`.
    #[schema(example = "right")]
    pub outcome: String,
}

/// The reports the caller sees, newest first.
#[utoipa::path(
    get,
    path = "/agent/reports",
    operation_id = "listAgentReports",
    tag = "agent",
    security(("bearer" = [])),
    params(ReportsQuery),
    responses(
        (status = 200, description = "Report, dal più recente", body = [ReportSummary]),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Tipo di report non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ReportsQuery>,
) -> ApiResult<Json<Vec<ReportSummary>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let mut query = reports::Entity::find()
        .filter(reports::Column::HouseholdId.eq(scope.household_id()))
        .filter(scope.visible_condition(reports::Column::AccountId));
    if let Some(kind) = &q.kind {
        if !KINDS.contains(&kind.as_str()) {
            return Err(validation("kind", "Usa `morning`, `weekly`, `special` o `briefing`"));
        }
        query = query.filter(reports::Column::Kind.eq(kind.as_str()));
    }
    let rows = query
        .order_by_desc(reports::Column::CreatedAt)
        .limit(q.limit.unwrap_or(50).clamp(1, 200))
        .all(&state.db)
        .await?;
    Ok(Json(rows.iter().map(Into::into).collect()))
}

async fn find(db: &impl ConnectionTrait, scope: &AgentScope, id: Uuid) -> ApiResult<reports::Model> {
    reports::Entity::find_by_id(id)
        .filter(reports::Column::HouseholdId.eq(scope.household_id()))
        .one(db)
        .await?
        .filter(|r| scope.sees(r.account_id))
        .ok_or(ApiError::NotFound("report"))
}

#[utoipa::path(
    get,
    path = "/agent/reports/{id}",
    operation_id = "getAgentReport",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Report")),
    responses(
        (status = 200, description = "Report con contenuto e previsioni", body = ReportDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Report non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn detail(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<ReportDetail>> {
    let scope = shared::scope(&state.db, &user).await?;
    let report = find(&state.db, &scope, id).await?;
    let preds = predictions::Entity::find()
        .filter(predictions::Column::ReportId.eq(report.id))
        .order_by_asc(predictions::Column::CheckBy)
        .all(&state.db)
        .await?;
    Ok(Json(ReportDetail {
        report: (&report).into(),
        body: report.body,
        predictions: preds.into_iter().map(Into::into).collect(),
    }))
}

/// Mark a report as read; a report already read keeps its first reading time.
#[utoipa::path(
    post,
    path = "/agent/reports/{id}/read",
    operation_id = "markAgentReportRead",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Report")),
    responses(
        (status = 200, description = "Report letto", body = ReportSummary),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Report non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn mark_read(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ReportSummary>> {
    let scope = shared::scope(&state.db, &user).await?;
    let report = find(&state.db, &scope, id).await?;
    if report.read_at.is_some() {
        return Ok(Json((&report).into()));
    }
    let mut am = report.into_active_model();
    am.read_at = Set(Some(Utc::now().into()));
    let saved = am.update(&state.db).await?;
    Ok(Json((&saved).into()))
}

/// Predictions tied to a report follow that report's visibility; the others are household-wide.
async fn visible_predictions(db: &impl ConnectionTrait, scope: &AgentScope) -> ApiResult<Vec<predictions::Model>> {
    let all = predictions::Entity::find()
        .filter(predictions::Column::HouseholdId.eq(scope.household_id()))
        .order_by_desc(predictions::Column::CheckBy)
        .all(db)
        .await?;
    let report_ids: HashSet<Uuid> = all.iter().filter_map(|p| p.report_id).collect();
    let visible_reports: HashSet<Uuid> = if report_ids.is_empty() {
        HashSet::new()
    } else {
        reports::Entity::find()
            .filter(reports::Column::Id.is_in(report_ids))
            .all(db)
            .await?
            .into_iter()
            .filter(|r| scope.sees(r.account_id))
            .map(|r| r.id)
            .collect()
    };
    Ok(all.into_iter().filter(|p| p.report_id.is_none_or(|r| visible_reports.contains(&r))).collect())
}

pub fn accuracy(items: &[predictions::Model]) -> Accuracy {
    let count = |o: &str| items.iter().filter(|p| p.outcome == o).count();
    let (right, wrong, pending) = (count("right"), count("wrong"), count("pending"));
    let pct_value =
        (right + wrong > 0).then(|| pct(share_pct(Decimal::from(right as u64), Decimal::from((right + wrong) as u64))));
    Accuracy { right, wrong, pending, pct: pct_value }
}

/// The predictions the caller sees, latest check date first, with the agent's accuracy.
#[utoipa::path(
    get,
    path = "/agent/predictions",
    operation_id = "listAgentPredictions",
    tag = "agent",
    security(("bearer" = [])),
    params(PredictionsQuery),
    responses(
        (status = 200, description = "Previsioni e precisione dell'agente", body = PredictionsDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Esito non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn list_predictions(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PredictionsQuery>,
) -> ApiResult<Json<PredictionsDto>> {
    if let Some(o) = &q.outcome {
        if !matches!(o.as_str(), "pending" | "right" | "wrong") {
            return Err(validation("outcome", "Usa `pending`, `right` o `wrong`"));
        }
    }
    let scope = shared::scope(&state.db, &user).await?;
    let all = visible_predictions(&state.db, &scope).await?;
    let accuracy = accuracy(&all);
    let items =
        all.into_iter().filter(|p| q.outcome.as_ref().is_none_or(|o| *o == p.outcome)).map(Into::into).collect();
    Ok(Json(PredictionsDto { items, accuracy }))
}

/// Mark a pending prediction as right or wrong; once marked it cannot change.
#[utoipa::path(
    post,
    path = "/agent/predictions/{id}/outcome",
    operation_id = "setAgentPredictionOutcome",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Previsione")),
    request_body = OutcomeRequest,
    responses(
        (status = 200, description = "Esito registrato", body = PredictionDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Previsione non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "La previsione ha già un esito", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Esito non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn set_outcome(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<OutcomeRequest>,
) -> ApiResult<Json<PredictionDto>> {
    if !matches!(req.outcome.as_str(), "right" | "wrong") {
        return Err(validation("outcome", "Usa `right` o `wrong`"));
    }
    let scope = shared::scope(&state.db, &user).await?;
    let prediction = visible_predictions(&state.db, &scope)
        .await?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or(ApiError::NotFound("prediction"))?;
    if prediction.outcome != "pending" {
        let marked = if prediction.outcome == "right" { "giusta" } else { "sbagliata" };
        return Err(ApiError::Conflict(format!("La previsione è già segnata come {marked}")));
    }
    let mut am = prediction.into_active_model();
    am.outcome = Set(req.outcome.clone());
    am.checked_at = Set(Some(Utc::now().into()));
    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    shared::audit_household(
        &txn,
        &scope,
        None,
        "agent.prediction_checked",
        Some(saved.id),
        Some(serde_json::json!({ "outcome": saved.outcome })),
    )
    .await?;
    txn.commit().await?;
    Ok(Json(saved.into()))
}
