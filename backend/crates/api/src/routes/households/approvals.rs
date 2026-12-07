//! Multi-signature requests ("doppia firma"): closing a shared account, changing ownership shares, restricting
//! another holder, changing a child account's policy when it has several guardians. The requester's own approval is recorded when they propose; the action is applied in the
//! same transaction as the decision that reaches `min_approvals`, and any rejection rejects the request.

use std::collections::HashSet;

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    routing::{get, post},
};
use chrono::{DateTime, Duration, FixedOffset, Utc};
use entity::{accounts, approval_decisions, approval_requests};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    accounts::{ChildPolicyDto, apply_policy, close_account},
    members::{GrantState, ShareInput, apply_grant_state, apply_shares},
    notifications::notify,
    shared::{PersonRef, invalid, persons_by_id, user_persons},
};
use crate::{
    audit::Event,
    auth::AuthUser,
    authz::{self, AccountCtx},
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/approvals", get(list))
        .route("/approvals/{id}", get(get_one))
        .route("/approvals/{id}/decide", post(decide))
}

/// Pending requests lapse after this long without a decision.
pub const APPROVAL_TTL: Duration = Duration::days(14);

pub const ACTION_CLOSE: &str = "account.close";
pub const ACTION_SHARES: &str = "shares.update";
pub const ACTION_RESTRICT: &str = "grant.restrict";
/// Changing a child account's policy when it has more than one guardian (doc 08, 8.6).
pub const ACTION_CHILD_POLICY: &str = "child_policy.update";

/// A change that every listed holder must sign ("doppia firma"); it lapses after 14 days.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Approval)]
pub struct ApprovalDto {
    pub id: Uuid,
    pub account_id: Uuid,
    #[schema(example = "Conto cointestato")]
    pub account_name: String,
    /// `account.close`, `shares.update`, `grant.restrict`, `child_policy.update` (other modules may add their own).
    #[schema(example = "shares.update")]
    pub action: String,
    /// The grant a `grant.restrict` request changes.
    pub subject_id: Option<Uuid>,
    /// What will be applied, by action (such as `{ shares }`, `{ before, after }`, `{ policy }`).
    #[schema(value_type = Object)]
    pub payload: Value,
    pub requested_by: Option<PersonRef>,
    /// Approvals needed: one per approver.
    pub min_approvals: i32,
    /// Approvals collected so far.
    pub approvals: i32,
    /// `pending`, `approved`, `rejected`, `expired` or `withdrawn`.
    #[schema(example = "pending")]
    pub status: String,
    pub expires_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub resolved_at: Option<DateTime<FixedOffset>>,
    pub decisions: Vec<DecisionDto>,
    /// The caller's own decision when they are an approver (`pending`, `approved`, `rejected`).
    pub my_decision: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ApprovalDecision)]
pub struct DecisionDto {
    pub person: Option<PersonRef>,
    /// `pending`, `approved` or `rejected`.
    #[schema(example = "approved")]
    pub decision: String,
    /// Whether the decision was confirmed with strong authentication.
    pub strong_auth: bool,
    pub comment: Option<String>,
    pub decided_at: Option<DateTime<FixedOffset>>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = DecideApproval)]
pub struct DecideRequest {
    /// `approved` or `rejected`.
    #[schema(example = "approved")]
    pub decision: String,
    #[validate(length(max = 500, message = "Il commento può avere al massimo 500 caratteri"))]
    #[schema(max_length = 500)]
    pub comment: Option<String>,
}

/// What a caller asks the other holders to sign.
pub struct NewRequest<'a> {
    pub action: &'a str,
    pub subject_id: Option<Uuid>,
    pub payload: Value,
    /// Everyone who must approve (the requester included when they are one of them).
    pub approvers: Vec<Uuid>,
    /// One line for the approvers' notification.
    pub summary: String,
}

/// Open an approval request on `ctx`'s account. The requester's decision is recorded as approved.
pub async fn create(
    db: &impl ConnectionTrait,
    ctx: &AccountCtx,
    user: &AuthUser,
    new: NewRequest<'_>,
) -> ApiResult<ApprovalDto> {
    let mut duplicate = approval_requests::Entity::find()
        .filter(approval_requests::Column::AccountId.eq(ctx.account_id()))
        .filter(approval_requests::Column::Action.eq(new.action))
        .filter(approval_requests::Column::Status.eq("pending"))
        .filter(approval_requests::Column::ExpiresAt.gt(Utc::now()));
    duplicate = match new.subject_id {
        Some(s) => duplicate.filter(approval_requests::Column::SubjectId.eq(s)),
        None => duplicate.filter(approval_requests::Column::SubjectId.is_null()),
    };
    if duplicate.one(db).await?.is_some() {
        return Err(ApiError::Conflict("C'è già una richiesta in attesa per questa modifica".into()));
    }

    let mut approvers = new.approvers;
    approvers.sort();
    approvers.dedup();
    let now = Utc::now();
    let request = approval_requests::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(ctx.account_id()),
        action: Set(new.action.into()),
        subject_id: Set(new.subject_id),
        payload: Set(new.payload),
        requested_by: Set(Some(ctx.person_id())),
        min_approvals: Set(approvers.len() as i32),
        status: Set("pending".into()),
        expires_at: Set(Some((now + APPROVAL_TTL).into())),
        created_at: Set(now.into()),
        resolved_at: Set(None),
    }
    .insert(db)
    .await?;

    let link = format!("/approvals/{}", request.id);
    for person_id in &approvers {
        let is_requester = *person_id == ctx.person_id();
        approval_decisions::ActiveModel {
            id: Set(Uuid::now_v7()),
            request_id: Set(request.id),
            person_id: Set(*person_id),
            decision: Set(if is_requester { "approved" } else { "pending" }.into()),
            strong_auth: Set(is_requester && user.has_recent_strong_auth()),
            comment: Set(None),
            decided_at: Set(is_requester.then(|| now.into())),
        }
        .insert(db)
        .await?;
        if !is_requester {
            let title = format!("{} chiede la tua approvazione", ctx.person.display_name);
            notify(db, *person_id, &title, &new.summary, Some(&link)).await?;
        }
    }
    Event::on(ctx, "approval.requested", Some(request.id))
        .after(serde_json::json!({ "action": request.action, "payload": request.payload }))
        .record(db)
        .await?;
    dto(db, request, &[ctx.person_id()]).await
}

/// Build the DTO; `viewer` are the caller's person ids (to fill `myDecision`).
pub async fn dto(
    db: &impl ConnectionTrait,
    request: approval_requests::Model,
    viewer: &[Uuid],
) -> ApiResult<ApprovalDto> {
    let decisions = approval_decisions::Entity::find()
        .filter(approval_decisions::Column::RequestId.eq(request.id))
        .order_by_asc(approval_decisions::Column::DecidedAt)
        .all(db)
        .await?;
    let people = persons_by_id(db, decisions.iter().map(|d| d.person_id).chain(request.requested_by)).await?;
    let account_name =
        accounts::Entity::find_by_id(request.account_id).one(db).await?.map(|a| a.name).unwrap_or_default();
    let approvals = decisions.iter().filter(|d| d.decision == "approved").count() as i32;
    let my_decision = decisions.iter().find(|d| viewer.contains(&d.person_id)).map(|d| d.decision.clone());
    Ok(ApprovalDto {
        id: request.id,
        account_id: request.account_id,
        account_name,
        action: request.action,
        subject_id: request.subject_id,
        payload: request.payload,
        requested_by: request.requested_by.and_then(|id| people.get(&id)).map(PersonRef::from),
        min_approvals: request.min_approvals,
        approvals,
        status: request.status,
        expires_at: request.expires_at,
        created_at: request.created_at,
        resolved_at: request.resolved_at,
        decisions: decisions
            .into_iter()
            .map(|d| DecisionDto {
                person: people.get(&d.person_id).map(PersonRef::from),
                decision: d.decision,
                strong_auth: d.strong_auth,
                comment: d.comment,
                decided_at: d.decided_at,
            })
            .collect(),
        my_decision,
    })
}

/// The pending request for `action` on an account, if any (shown next to the thing it would change).
pub async fn pending_for(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    action: &str,
    viewer: &[Uuid],
) -> ApiResult<Option<ApprovalDto>> {
    let request = approval_requests::Entity::find()
        .filter(approval_requests::Column::AccountId.eq(account_id))
        .filter(approval_requests::Column::Action.eq(action))
        .filter(approval_requests::Column::Status.eq("pending"))
        .filter(approval_requests::Column::ExpiresAt.gt(Utc::now()))
        .order_by_desc(approval_requests::Column::CreatedAt)
        .one(db)
        .await?;
    match request {
        Some(r) => Ok(Some(dto(db, r, viewer).await?)),
        None => Ok(None),
    }
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// `mine` (default: waiting for the caller), `created` (opened by the caller) or `all`.
    #[param(example = "mine")]
    pub scope: Option<String>,
}

/// `GET /approvals?scope=mine|created|all`: pending, unexpired requests, newest first, on accounts the caller can
/// still open.
///
/// - `mine` (default, the original behaviour): requests waiting for the caller's own decision.
/// - `created`: requests the caller opened that are still waiting for someone else (so a requester sees them after
///   a reload; their own `myDecision` is `approved`).
/// - `all`: both, without duplicates.
///
/// Any other scope is a 422 on `scope`.
#[utoipa::path(
    get,
    path = "/approvals",
    operation_id = "listApprovals",
    tag = "households",
    security(("bearer" = [])),
    params(ListQuery),
    responses(
        (status = 200, description = "Richieste in attesa, dalla più recente", body = Vec<ApprovalDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Ambito non valido", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<ApprovalDto>>> {
    let (waiting_mine, created) = match q.scope.as_deref().unwrap_or("mine") {
        "mine" => (true, false),
        "created" => (false, true),
        "all" => (true, true),
        _ => return Err(invalid("scope", "one_of", "Ambito non valido: usa mine, created o all")),
    };
    let db = &state.db;
    let me: Vec<Uuid> = user_persons(db, user.user_id).await?.into_iter().map(|p| p.id).collect();
    if me.is_empty() {
        return Ok(Json(vec![]));
    }
    let mut ids: Vec<Uuid> = Vec::new();
    if waiting_mine {
        ids.extend(
            approval_decisions::Entity::find()
                .filter(approval_decisions::Column::PersonId.is_in(me.clone()))
                .filter(approval_decisions::Column::Decision.eq("pending"))
                .all(db)
                .await?
                .into_iter()
                .map(|d| d.request_id),
        );
    }
    if created {
        ids.extend(
            approval_requests::Entity::find()
                .filter(approval_requests::Column::RequestedBy.is_in(me.clone()))
                .filter(approval_requests::Column::Status.eq("pending"))
                .all(db)
                .await?
                .into_iter()
                .map(|r| r.id),
        );
    }
    ids.sort();
    ids.dedup();
    if ids.is_empty() {
        return Ok(Json(vec![]));
    }
    let requests = approval_requests::Entity::find()
        .filter(approval_requests::Column::Id.is_in(ids))
        .filter(approval_requests::Column::Status.eq("pending"))
        .filter(approval_requests::Column::ExpiresAt.gt(Utc::now()))
        .order_by_desc(approval_requests::Column::CreatedAt)
        .all(db)
        .await?;
    let mut out = Vec::with_capacity(requests.len());
    for r in requests {
        // Only requests on accounts the caller can still open.
        if authz::account(db, &user, r.account_id).await.is_ok() {
            out.push(dto(db, r, &me).await?);
        }
    }
    Ok(Json(out))
}

/// One request, on an account the caller can open.
#[utoipa::path(
    get,
    path = "/approvals/{id}",
    operation_id = "getApproval",
    tag = "households",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Richiesta di approvazione")),
    responses(
        (status = 200, description = "Richiesta di approvazione", body = ApprovalDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Richiesta non trovata", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn get_one(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<ApprovalDto>> {
    let db = &state.db;
    let request = approval_requests::Entity::find_by_id(id).one(db).await?.ok_or(ApiError::NotFound("approval"))?;
    let ctx = authz::account(db, &user, request.account_id).await.map_err(|_| ApiError::NotFound("approval"))?;
    Ok(Json(dto(db, request, &[ctx.person_id()]).await?))
}

/// Approve or reject (strong auth). The last approval applies the change; any rejection rejects the request.
#[utoipa::path(
    post,
    path = "/approvals/{id}/decide",
    operation_id = "decideApproval",
    tag = "households",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Richiesta di approvazione")),
    request_body = DecideRequest,
    responses(
        (status = 200, description = "Decisione registrata (ed eventuale modifica applicata)", body = ApprovalDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`not_an_approver`, oppure `strong_auth_required`", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Richiesta non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Richiesta non più in attesa, scaduta, o già decisa da te", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn decide(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<DecideRequest>,
) -> ApiResult<Json<ApprovalDto>> {
    req.validate()?;
    let approve = match req.decision.as_str() {
        "approved" => true,
        "rejected" => false,
        _ => {
            return Err(invalid("decision", "one_of", "Scegli se approvare o rifiutare la richiesta"));
        }
    };

    let txn = state.db.begin().await?;
    let request = approval_requests::Entity::find_by_id(id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("approval"))?;
    let ctx = authz::account(&txn, &user, request.account_id).await.map_err(|_| ApiError::NotFound("approval"))?;
    let mine = approval_decisions::Entity::find()
        .filter(approval_decisions::Column::RequestId.eq(request.id))
        .filter(approval_decisions::Column::PersonId.eq(ctx.person_id()))
        .one(&txn)
        .await?
        .ok_or_else(|| ApiError::forbidden("not_an_approver"))?;
    user.require_strong_auth()?;
    if request.status != "pending" {
        return Err(ApiError::Conflict(closed_request_message(&request.status)));
    }
    if request.expires_at.is_some_and(|at| at <= Utc::now()) {
        let mut expired = request.into_active_model();
        expired.status = Set("expired".into());
        expired.resolved_at = Set(Some(Utc::now().into()));
        expired.update(&txn).await?;
        txn.commit().await?;
        return Err(ApiError::Conflict(closed_request_message("expired")));
    }
    if mine.decision != "pending" {
        return Err(ApiError::Conflict("Hai già risposto a questa richiesta".into()));
    }

    let now = Utc::now();
    let mut decision = mine.into_active_model();
    decision.decision = Set(req.decision.clone());
    decision.strong_auth = Set(true);
    decision.comment = Set(req.comment.map(|c| c.trim().to_owned()).filter(|c| !c.is_empty()));
    decision.decided_at = Set(Some(now.into()));
    decision.update(&txn).await?;

    let decisions = approval_decisions::Entity::find()
        .filter(approval_decisions::Column::RequestId.eq(request.id))
        .all(&txn)
        .await?;
    let approvals = decisions.iter().filter(|d| d.decision == "approved").count() as i32;
    let resolution = if !approve {
        Some("rejected")
    } else if approvals >= request.min_approvals {
        apply(&txn, &ctx, &request).await?;
        Some("approved")
    } else {
        None
    };

    let request = match resolution {
        Some(status) => {
            let mut active = request.into_active_model();
            active.status = Set(status.into());
            active.resolved_at = Set(Some(now.into()));
            active.update(&txn).await?
        }
        None => request,
    };
    let verb = if approve { "approval.approved" } else { "approval.rejected" };
    Event::on(&ctx, verb, Some(request.id))
        .after(serde_json::json!({ "action": request.action, "status": request.status }))
        .record(&txn)
        .await?;

    if let Some(status) = resolution {
        let title = match status {
            "approved" => "Richiesta approvata",
            _ => "Richiesta rifiutata",
        };
        let body = format!("{} · {}", ctx.account.name, describe(&request.action));
        let link = format!("/approvals/{}", request.id);
        let people: HashSet<Uuid> = decisions.iter().map(|d| d.person_id).chain(request.requested_by).collect();
        for person_id in people.iter().filter(|p| **p != ctx.person_id()) {
            notify(&txn, *person_id, title, &body, Some(&link)).await?;
        }
    }
    let out = dto(&txn, request, &[ctx.person_id()]).await?;
    txn.commit().await?;
    Ok(Json(out))
}

/// Carry out an approved request. Unknown actions belong to other modules, which act on the status.
async fn apply(db: &impl ConnectionTrait, ctx: &AccountCtx, request: &approval_requests::Model) -> ApiResult<()> {
    match request.action.as_str() {
        ACTION_CLOSE => close_account(db, ctx).await,
        ACTION_SHARES => {
            let shares: Vec<ShareInput> = serde_json::from_value(request.payload["shares"].clone())
                .map_err(|e| anyhow::anyhow!("bad shares payload: {e}"))?;
            apply_shares(db, ctx, &shares).await
        }
        ACTION_RESTRICT => {
            let grant_id = request.subject_id.ok_or_else(|| anyhow::anyhow!("grant.restrict without subject"))?;
            let state: GrantState = serde_json::from_value(request.payload["after"].clone())
                .map_err(|e| anyhow::anyhow!("bad grant payload: {e}"))?;
            apply_grant_state(db, ctx, grant_id, &state).await
        }
        ACTION_CHILD_POLICY => {
            let policy: ChildPolicyDto = serde_json::from_value(request.payload["policy"].clone())
                .map_err(|e| anyhow::anyhow!("bad child policy payload: {e}"))?;
            apply_policy(db, ctx, &policy).await
        }
        _ => Ok(()),
    }
}

/// Conflict message for deciding on a request that is no longer pending.
fn closed_request_message(status: &str) -> String {
    let state = match status {
        "approved" => "è già stata approvata",
        "rejected" => "è stata rifiutata",
        "expired" => "è scaduta",
        "withdrawn" => "è stata ritirata",
        _ => "non è più in attesa",
    };
    format!("La richiesta {state}")
}

pub fn describe(action: &str) -> &'static str {
    match action {
        ACTION_CLOSE => "chiusura del conto",
        ACTION_SHARES => "modifica delle quote",
        ACTION_RESTRICT => "modifica dei permessi",
        ACTION_CHILD_POLICY => "regole del conto figlio",
        _ => "richiesta",
    }
}
