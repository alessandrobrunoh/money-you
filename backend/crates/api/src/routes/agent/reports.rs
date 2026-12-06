//! `/agent/reports` (7.5–7.8) and `/agent/predictions` (7.6, 7.7, 7.12).

use std::collections::HashSet;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{predictions, reports};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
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

const KINDS: &[&str] = &["morning", "weekly", "special", "briefing"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSummary {
    pub id: Uuid,
    pub kind: String,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDetail {
    #[serde(flatten)]
    pub report: ReportSummary,
    pub body: Value,
    pub predictions: Vec<PredictionDto>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PredictionDto {
    pub id: Uuid,
    pub report_id: Option<Uuid>,
    pub statement: String,
    pub confidence: Decimal,
    pub check_by: NaiveDate,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Accuracy {
    pub right: usize,
    pub wrong: usize,
    pub pending: usize,
    /// `right / (right + wrong) × 100`; `null` before any prediction is checked.
    pub pct: Option<Decimal>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PredictionsDto {
    pub items: Vec<PredictionDto>,
    pub accuracy: Accuracy,
}

#[derive(Debug, Deserialize)]
pub struct ReportsQuery {
    pub kind: Option<String>,
    pub limit: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub struct PredictionsQuery {
    pub outcome: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OutcomeRequest {
    pub outcome: String,
}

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
            return Err(validation(
                "kind",
                "must be morning, weekly, special or briefing",
            ));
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

async fn find(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    id: Uuid,
) -> ApiResult<reports::Model> {
    reports::Entity::find_by_id(id)
        .filter(reports::Column::HouseholdId.eq(scope.household_id()))
        .one(db)
        .await?
        .filter(|r| scope.sees(r.account_id))
        .ok_or(ApiError::NotFound("report"))
}

async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ReportDetail>> {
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
async fn visible_predictions(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
) -> ApiResult<Vec<predictions::Model>> {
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
    Ok(all
        .into_iter()
        .filter(|p| p.report_id.is_none_or(|r| visible_reports.contains(&r)))
        .collect())
}

pub fn accuracy(items: &[predictions::Model]) -> Accuracy {
    let count = |o: &str| items.iter().filter(|p| p.outcome == o).count();
    let (right, wrong, pending) = (count("right"), count("wrong"), count("pending"));
    let pct_value = (right + wrong > 0).then(|| {
        pct(share_pct(
            Decimal::from(right as u64),
            Decimal::from((right + wrong) as u64),
        ))
    });
    Accuracy {
        right,
        wrong,
        pending,
        pct: pct_value,
    }
}

async fn list_predictions(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<PredictionsQuery>,
) -> ApiResult<Json<PredictionsDto>> {
    if let Some(o) = &q.outcome {
        if !matches!(o.as_str(), "pending" | "right" | "wrong") {
            return Err(validation("outcome", "must be pending, right or wrong"));
        }
    }
    let scope = shared::scope(&state.db, &user).await?;
    let all = visible_predictions(&state.db, &scope).await?;
    let accuracy = accuracy(&all);
    let items = all
        .into_iter()
        .filter(|p| q.outcome.as_ref().is_none_or(|o| *o == p.outcome))
        .map(Into::into)
        .collect();
    Ok(Json(PredictionsDto { items, accuracy }))
}

async fn set_outcome(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<OutcomeRequest>,
) -> ApiResult<Json<PredictionDto>> {
    if !matches!(req.outcome.as_str(), "right" | "wrong") {
        return Err(validation("outcome", "must be right or wrong"));
    }
    let scope = shared::scope(&state.db, &user).await?;
    let prediction = visible_predictions(&state.db, &scope)
        .await?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or(ApiError::NotFound("prediction"))?;
    if prediction.outcome != "pending" {
        return Err(ApiError::Conflict(format!(
            "prediction already marked {}",
            prediction.outcome
        )));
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
