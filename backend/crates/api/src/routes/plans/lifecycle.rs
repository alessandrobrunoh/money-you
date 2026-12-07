//! Plan lifecycle: submit, approve, reject, withdraw (4.3). Approvals need a recent strong auth (D8).

use crate::extract::Path;
use axum::{Json, Router, extract::State, routing::post};
use chrono::Utc;
use entity::{plan_approvals, plan_versions};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, IntoActiveModel, QueryFilter, QuerySelect, Set,
    TransactionTrait,
};
use serde::Deserialize;
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{
    PlanSummary, find_plan, holders, put_in_force, require_status,
    versions::{PlanDetail, build_detail, check_submittable},
};
use crate::{
    audit,
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/plans/{plan_id}/submit", post(submit))
        .route("/accounts/{account_id}/plans/{plan_id}/approve", post(approve))
        .route("/accounts/{account_id}/plans/{plan_id}/reject", post(reject))
        .route("/accounts/{account_id}/plans/{plan_id}/withdraw", post(withdraw))
}

/// How the server verified the signer: strong auth is a password (or TOTP) re-entry on the session.
const SIGN_METHOD: &str = "password";

/// Optional note attached to an approval or a rejection.
#[derive(Debug, Default, Deserialize, Validate, ToSchema)]
#[schema(as = PlanDecisionRequest)]
pub struct DecisionBody {
    #[validate(length(max = 1000))]
    #[schema(max_length = 1000)]
    pub comment: Option<String>,
}

/// Lock the version row for the rest of the transaction, so concurrent decisions serialise.
async fn lock_plan(txn: &DatabaseTransaction, plan_id: Uuid) -> ApiResult<plan_versions::Model> {
    plan_versions::Entity::find_by_id(plan_id).lock_exclusive().one(txn).await?.ok_or(ApiError::NotFound("plan"))
}

/// Send a draft for approval. With a single holder (who submits) it goes straight into force. Needs strong auth.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/plans/{plan_id}/submit",
    operation_id = "submitPlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Bozza del piano"),
    ),
    responses(
        (status = 200, description = "Piano inviato per l'approvazione, oppure già in vigore o programmato", body = PlanDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante, conto in sola lettura o conferma dell'identità richiesta", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il piano non è una bozza", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Bozza incompleta: target o voci mancanti", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn submit(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<PlanDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    user.require_strong_auth()?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    require_status(&plan, "draft")?;
    check_submittable(&state.db, &plan).await?;
    let approvers = holders(&state.db, account_id).await?;

    let txn = state.db.begin().await?;
    let plan = lock_plan(&txn, plan.id).await?;
    require_status(&plan, "draft")?;
    plan_approvals::Entity::delete_many().filter(plan_approvals::Column::PlanVersionId.eq(plan.id)).exec(&txn).await?;
    let now = Utc::now();
    let self_signs = ctx.can(Permission::PlanApprove);
    let mut pending = 0;
    for person in &approvers {
        let signed = self_signs && person.id == ctx.person_id();
        if !signed {
            pending += 1;
        }
        plan_approvals::ActiveModel {
            id: Set(Uuid::now_v7()),
            plan_version_id: Set(plan.id),
            person_id: Set(person.id),
            decision: Set(if signed { "approved" } else { "pending" }.into()),
            method: Set(signed.then(|| SIGN_METHOD.into())),
            comment: Set(None),
            decided_at: Set(signed.then(|| now.into())),
        }
        .insert(&txn)
        .await?;
    }

    let mut am = plan.into_active_model();
    am.submitted_by = Set(Some(ctx.person_id()));
    am.submitted_at = Set(Some(now.into()));
    if pending > 0 {
        am.status = Set("pending_approval".into());
    }
    let plan = am.update(&txn).await?;
    let plan = if pending == 0 { put_in_force(&txn, plan).await? } else { plan };
    audit::Event::on(&ctx, "plan.submitted", Some(plan.id))
        .after(json!({ "status": plan.status, "approvers": approvers.len(), "pending": pending }))
        .record(&txn)
        .await?;
    if pending == 0 {
        record_in_force(&ctx, &plan, &txn).await?;
    }
    txn.commit().await?;
    Ok(Json(build_detail(&state, &ctx, plan).await?))
}

/// Approve a pending version as one of its holders. The last approval puts it into force. Needs strong auth.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/plans/{plan_id}/approve",
    operation_id = "approvePlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Piano in attesa di approvazione"),
    ),
    request_body = Option<DecisionBody>,
    responses(
        (status = 200, description = "Approvazione registrata", body = PlanDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Non sei tra chi approva, conto in sola lettura o conferma dell'identità richiesta", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Piano non in attesa o decisione già presa", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Commento troppo lungo", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn approve(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
    body: Option<Json<DecisionBody>>,
) -> ApiResult<Json<PlanDetail>> {
    decide(state, user, account_id, plan_id, body.map(|b| b.0).unwrap_or_default(), true).await
}

/// Reject a pending version as one of its holders: the version becomes `rejected`. Needs strong auth.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/plans/{plan_id}/reject",
    operation_id = "rejectPlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Piano in attesa di approvazione"),
    ),
    request_body = Option<DecisionBody>,
    responses(
        (status = 200, description = "Piano rifiutato", body = PlanDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Non sei tra chi approva, conto in sola lettura o conferma dell'identità richiesta", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Piano non in attesa o decisione già presa", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Commento troppo lungo", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn reject(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
    body: Option<Json<DecisionBody>>,
) -> ApiResult<Json<PlanDetail>> {
    decide(state, user, account_id, plan_id, body.map(|b| b.0).unwrap_or_default(), false).await
}

/// Record the caller's decision. All approvals → in force; any rejection → rejected.
async fn decide(
    state: AppState,
    user: AuthUser,
    account_id: Uuid,
    plan_id: Uuid,
    body: DecisionBody,
    approved: bool,
) -> ApiResult<Json<PlanDetail>> {
    body.validate()?;
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanApprove)?;
    ctx.require_writable()?;
    user.require_strong_auth()?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    require_status(&plan, "pending_approval")?;

    let txn = state.db.begin().await?;
    let plan = lock_plan(&txn, plan.id).await?;
    require_status(&plan, "pending_approval")?;
    let rows =
        plan_approvals::Entity::find().filter(plan_approvals::Column::PlanVersionId.eq(plan.id)).all(&txn).await?;
    let mine = rows
        .iter()
        .find(|r| r.person_id == ctx.person_id())
        .cloned()
        .ok_or_else(|| ApiError::forbidden("not_an_approver"))?;
    if mine.decision != "pending" {
        let decided = if mine.decision == "approved" { "approvato" } else { "rifiutato" };
        return Err(ApiError::Conflict(format!("Hai già {decided} questo piano")));
    }
    let mut am = mine.clone().into_active_model();
    am.decision = Set(if approved { "approved" } else { "rejected" }.into());
    am.method = Set(Some(SIGN_METHOD.into()));
    am.comment = Set(body.comment.filter(|c| !c.trim().is_empty()));
    am.decided_at = Set(Some(Utc::now().into()));
    am.update(&txn).await?;

    let still_pending = rows.iter().filter(|r| r.id != mine.id && r.decision != "approved").count();
    let plan = if !approved {
        let mut am = plan.into_active_model();
        am.status = Set("rejected".into());
        am.update(&txn).await?
    } else if still_pending == 0 {
        put_in_force(&txn, plan).await?
    } else {
        plan
    };
    audit::Event::on(&ctx, if approved { "plan.approval_given" } else { "plan.rejected" }, Some(plan.id))
        .after(json!({ "status": plan.status, "pending": if approved { still_pending } else { 0 } }))
        .record(&txn)
        .await?;
    if approved && still_pending == 0 {
        record_in_force(&ctx, &plan, &txn).await?;
    }
    txn.commit().await?;
    Ok(Json(build_detail(&state, &ctx, plan).await?))
}

/// The submitter takes a pending version back; it cannot be resubmitted (duplicate it as a new draft).
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/plans/{plan_id}/withdraw",
    operation_id = "withdrawPlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Piano in attesa di approvazione"),
    ),
    responses(
        (status = 200, description = "Piano ritirato", body = PlanDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Solo chi ha inviato il piano può ritirarlo", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il piano non è in attesa di approvazione", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn withdraw(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<PlanDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    require_status(&plan, "pending_approval")?;
    // Versions submitted before `submitted_by` existed fall back to their creator.
    if plan.submitted_by.or(plan.created_by) != Some(ctx.person_id()) {
        return Err(ApiError::forbidden("not_the_submitter"));
    }
    let txn = state.db.begin().await?;
    let plan = lock_plan(&txn, plan.id).await?;
    require_status(&plan, "pending_approval")?;
    let mut am = plan.into_active_model();
    am.status = Set("withdrawn".into());
    let plan = am.update(&txn).await?;
    audit::Event::on(&ctx, "plan.withdrawn", Some(plan.id)).after(PlanSummary::from(&plan)).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(build_detail(&state, &ctx, plan).await?))
}

async fn record_in_force(ctx: &AccountCtx, plan: &plan_versions::Model, txn: &DatabaseTransaction) -> ApiResult<()> {
    let action = if plan.status == "scheduled" { "plan.scheduled" } else { "plan.activated" };
    audit::Event::on(ctx, action, Some(plan.id)).after(PlanSummary::from(plan)).record(txn).await
}
