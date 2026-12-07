//! Accounts: list (8.1), create (8.3), detail, rename, close (8.4 "Chiudi o dividi"), child policy (8.6), audit.

use std::collections::HashMap;

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{accounts, audit_events, child_account_policies, guardianships, households, invitations, persons};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    approvals::{self, ACTION_CHILD_POLICY, ACTION_CLOSE, NewRequest},
    shared::{
        AccountDto, NOT_IN_HOUSEHOLD, Outcome, PersonRef, account_dto, account_status_message, age_on, holders,
        household_name, invalid, persons_by_id, user_persons, validate_color,
    },
};
use crate::{
    audit::Event,
    auth::AuthUser,
    authz::{self, Permission},
    domain::setup,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts", get(list).post(create))
        .route("/accounts/{account_id}", get(get_one).patch(update))
        .route("/accounts/{account_id}/close", post(close))
        .route("/accounts/{account_id}/child-policy", get(get_policy).put(put_policy))
        .route("/accounts/{account_id}/audit", get(audit_log))
}

const KINDS: &[&str] = &["personal", "joint", "child", "sandbox"];

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = NewAccount)]
pub struct NewAccountRequest {
    #[validate(length(min = 1, max = 80, message = "Il nome deve avere da 1 a 80 caratteri"))]
    #[schema(example = "Conto di Giulia", min_length = 1, max_length = 80)]
    pub name: String,
    /// `personal`, `joint`, `child` or `sandbox` ("in lettura" is not a kind: it is a viewer grant).
    #[schema(example = "child")]
    pub kind: String,
    /// Colour token; defaults by kind (`primary`, `secondary`, `success`, `neutral`).
    #[schema(example = "success", max_length = 32)]
    pub color: Option<String>,
    /// Required for `child`, not allowed otherwise: a minor of the household.
    pub beneficiary_person_id: Option<Uuid>,
}

/// Only the fields sent change.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateAccount)]
pub struct AccountPatch {
    #[validate(length(min = 1, max = 80, message = "Il nome deve avere da 1 a 80 caratteri"))]
    #[schema(min_length = 1, max_length = 80)]
    pub name: Option<String>,
    #[schema(example = "secondary", max_length = 32)]
    pub color: Option<String>,
}

/// The rules of a child account (8.6).
#[derive(Debug, Serialize, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ChildPolicy)]
pub struct ChildPolicyDto {
    /// Guardians that must sign a withdrawal ("due firme").
    #[validate(range(min = 1, max = 5, message = "Servono da 1 a 5 firme"))]
    #[schema(minimum = 1, maximum = 5, example = 2)]
    pub withdraw_approvals: i32,
    /// Age from which the child can see the account (not above `transferAge`).
    #[validate(range(min = 0, max = 18, message = "L'età deve essere tra 0 e 18 anni"))]
    #[schema(minimum = 0, maximum = 18, example = 14)]
    pub beneficiary_view_age: i32,
    /// Age at which the account passes to the child.
    #[validate(range(min = 18, max = 30, message = "L'età del trasferimento deve essere tra 18 e 30 anni"))]
    #[schema(minimum = 18, maximum = 30, example = 18)]
    pub transfer_age: i32,
    /// Notice to the guardians before the transfer, in days.
    #[validate(range(min = 0, max = 365, message = "Il preavviso deve essere tra 0 e 365 giorni"))]
    #[schema(minimum = 0, maximum = 365, example = 90)]
    pub transfer_notice_days: i32,
    /// EUR, not negative.
    pub target_amount: Option<Decimal>,
    /// EUR, not negative.
    pub monthly_contribution: Option<Decimal>,
}

/// The child-account rules with the beneficiary, the guardians and any change awaiting approval.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ChildPolicyDetail)]
pub struct ChildPolicyResponse {
    #[serde(flatten)]
    pub policy: ChildPolicyDto,
    pub beneficiary: Option<PersonRef>,
    pub beneficiary_age: Option<i32>,
    pub guardians: Vec<PersonRef>,
    /// A change waiting for the other guardians' approval, if any.
    pub pending_change: Option<Box<approvals::ApprovalDto>>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AuditQuery {
    /// How many events, newest first (default 50, max 200).
    #[param(minimum = 1, maximum = 200)]
    pub limit: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AccountAuditEvent)]
pub struct AuditEventDto {
    pub id: Uuid,
    /// Such as `account.created`, `grant.updated`, `shares.updated`.
    #[schema(example = "account.updated")]
    pub action: String,
    /// `person`, `agent` or `system`.
    #[schema(example = "person")]
    pub actor_kind: String,
    pub actor: Option<PersonRef>,
    pub subject_id: Option<Uuid>,
    #[schema(value_type = Option<Object>)]
    pub before: Option<Value>,
    #[schema(value_type = Option<Object>)]
    pub after: Option<Value>,
    pub created_at: DateTime<FixedOffset>,
}

// ---------- list / create / detail ----------

/// Every account the caller can see, in all the households they belong to.
#[utoipa::path(
    get,
    path = "/accounts",
    operation_id = "listAccounts",
    tag = "households",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Conti visibili, dal più vecchio", body = Vec<AccountDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<AccountDto>>> {
    let db = &state.db;
    let persons = user_persons(db, user.user_id).await?;
    let household_ids: Vec<Uuid> = persons.iter().map(|p| p.household_id).collect();
    let names: HashMap<Uuid, String> = if household_ids.is_empty() {
        HashMap::new()
    } else {
        households::Entity::find()
            .filter(households::Column::Id.is_in(household_ids))
            .all(db)
            .await?
            .into_iter()
            .map(|h| (h.id, h.name))
            .collect()
    };
    let mut rows = Vec::new();
    for person in &persons {
        rows.extend(authz::visible_accounts(db, person.id).await?);
    }
    rows.sort_by_key(|(a, _)| a.created_at);
    let mut out = Vec::with_capacity(rows.len());
    for (account, grant) in rows {
        let name = names.get(&account.household_id).cloned().unwrap_or_default();
        out.push(account_dto(db, account, &grant, name).await?);
    }
    Ok(Json(out))
}

/// Create an account in the caller's household; they become its owner (and guardian of a child account).
#[utoipa::path(
    post,
    path = "/accounts",
    operation_id = "createAccount",
    tag = "households",
    security(("bearer" = [])),
    request_body = NewAccountRequest,
    responses(
        (status = 201, description = "Conto creato", body = AccountDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`household.member`: esterni e minorenni non creano conti", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi (tipo, colore, beneficiario)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<NewAccountRequest>,
) -> ApiResult<(StatusCode, Json<AccountDto>)> {
    req.validate()?;
    if !KINDS.contains(&req.kind.as_str()) {
        return Err(invalid(
            "kind",
            "one_of",
            "Tipo di conto non valido: scegli personale, cointestato, figlio o prova",
        ));
    }
    let color = req.color.as_deref().unwrap_or(match req.kind.as_str() {
        "joint" => "secondary",
        "child" => "success",
        "sandbox" => "neutral",
        _ => "primary",
    });
    validate_color(color)?;
    let ctx = authz::household(&state.db, &user).await?;
    if ctx.person.household_role == "external" || ctx.person.kind == "minor" {
        return Err(ApiError::forbidden("household.member"));
    }

    let beneficiary = match (req.kind.as_str(), req.beneficiary_person_id) {
        ("child", Some(id)) => {
            let person = persons::Entity::find_by_id(id)
                .one(&state.db)
                .await?
                .filter(|p| p.household_id == ctx.household_id)
                .ok_or_else(|| invalid("beneficiaryPersonId", "unknown_person", NOT_IN_HOUSEHOLD))?;
            let is_minor =
                person.kind == "minor" && person.birth_date.is_none_or(|b| age_on(b, Utc::now().date_naive()) < 18);
            if !is_minor {
                return Err(invalid("beneficiaryPersonId", "not_minor", "Il beneficiario deve essere minorenne"));
            }
            Some(person.id)
        }
        ("child", None) => {
            return Err(invalid("beneficiaryPersonId", "required", "Scegli il figlio a cui è intestato il conto"));
        }
        (_, Some(_)) => {
            return Err(invalid("beneficiaryPersonId", "not_allowed", "Solo i conti figlio hanno un beneficiario"));
        }
        (_, None) => None,
    };

    let txn = state.db.begin().await?;
    let account = setup::account(
        &txn,
        setup::NewAccount {
            household_id: ctx.household_id,
            creator: &ctx.person,
            name: req.name.trim(),
            kind: &req.kind,
            color,
            beneficiary_person_id: beneficiary,
        },
    )
    .await?;
    if req.kind == "child" {
        guardianships::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account.id),
            guardian_person_id: Set(ctx.person.id),
            since: Set(Utc::now().date_naive()),
            until: Set(None),
        }
        .insert(&txn)
        .await?;
        let defaults = default_policy();
        child_account_policies::ActiveModel {
            account_id: Set(account.id),
            withdraw_approvals: Set(defaults.withdraw_approvals),
            beneficiary_view_age: Set(defaults.beneficiary_view_age),
            transfer_age: Set(defaults.transfer_age),
            transfer_notice_days: Set(defaults.transfer_notice_days),
            target_amount: Set(None),
            monthly_contribution: Set(None),
        }
        .insert(&txn)
        .await?;
    }
    let account_ctx = authz::account(&txn, &user, account.id).await?;
    Event::on(&account_ctx, "account.created", Some(account.id))
        .after(serde_json::json!({ "name": account.name, "kind": account.kind }))
        .record(&txn)
        .await?;
    let name = household_name(&txn, ctx.household_id).await?;
    let dto = account_dto(&txn, account, &account_ctx.grant, name).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// One account, with the value when the caller has `balance.view`.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}",
    operation_id = "getAccount",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Conto", body = AccountDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.view` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn get_one(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<AccountDto>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let name = household_name(&state.db, ctx.household_id()).await?;
    Ok(Json(account_dto(&state.db, ctx.account, &ctx.grant, name).await?))
}

/// Rename the account or change its colour.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}",
    operation_id = "updateAccount",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = AccountPatch,
    responses(
        (status = 200, description = "Conto aggiornato", body = AccountDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.manage` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso: si può solo consultare", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<AccountPatch>,
) -> ApiResult<Json<AccountDto>> {
    req.validate()?;
    if let Some(color) = &req.color {
        validate_color(color)?;
    }
    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    ctx.require(Permission::AccountManage)?;
    ctx.require_writable()?;
    let before = serde_json::json!({ "name": ctx.account.name, "color": ctx.account.color });
    let mut active = ctx.account.clone().into_active_model();
    if let Some(name) = &req.name {
        active.name = Set(name.trim().to_owned());
    }
    if let Some(color) = &req.color {
        active.color = Set(color.clone());
    }
    let account = active.update(&txn).await?;
    Event::on(&ctx, "account.updated", Some(account_id))
        .before(before)
        .after(serde_json::json!({ "name": account.name, "color": account.color }))
        .record(&txn)
        .await?;
    let name = household_name(&txn, ctx.household_id()).await?;
    let dto = account_dto(&txn, account, &ctx.grant, name).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

// ---------- close ----------

/// A single holder closes at once (strong auth); with several holders every one of them must approve.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/close",
    operation_id = "closeAccount",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Conto chiuso (un solo titolare)", body = AccountDto),
        (status = 202, description = "Richiesta di approvazione aperta per gli altri titolari", body = approvals::ApprovalDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.manage` mancante, oppure `strong_auth_required`", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto non attivo, o richiesta già in attesa", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn close(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Outcome<AccountDto>> {
    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    ctx.require(Permission::AccountManage)?;
    ctx.require_writable()?;
    user.require_strong_auth()?;

    let holders = holders(&txn, account_id).await?;
    if holders.len() <= 1 {
        close_account(&txn, &ctx).await?;
        let account = accounts::Entity::find_by_id(account_id).one(&txn).await?.ok_or(ApiError::NotFound("account"))?;
        let name = household_name(&txn, ctx.household_id()).await?;
        let dto = account_dto(&txn, account, &ctx.grant, name).await?;
        txn.commit().await?;
        return Ok(Outcome::Applied(dto));
    }
    let request = approvals::create(
        &txn,
        &ctx,
        &user,
        NewRequest {
            action: ACTION_CLOSE,
            subject_id: None,
            payload: serde_json::json!({}),
            approvers: holders.iter().map(|(_, p)| p.id).collect(),
            summary: format!("Chiusura del conto {}", ctx.account.name),
        },
    )
    .await?;
    txn.commit().await?;
    Ok(Outcome::pending(request))
}

/// Mark the account closed (read-only from now on) and drop its pending invitations.
pub async fn close_account(db: &impl ConnectionTrait, ctx: &authz::AccountCtx) -> ApiResult<()> {
    let account = accounts::Entity::find_by_id(ctx.account_id()).one(db).await?.ok_or(ApiError::NotFound("account"))?;
    if !matches!(account.status.as_str(), "active" | "closing") {
        return Err(ApiError::Conflict(account_status_message(&account.status)));
    }
    let before = account.status.clone();
    let mut active = account.into_active_model();
    active.status = Set("closed".into());
    active.update(db).await?;
    invitations::Entity::update_many()
        .col_expr(invitations::Column::Status, Expr::value("revoked"))
        .filter(invitations::Column::AccountId.eq(ctx.account_id()))
        .filter(invitations::Column::Status.eq("pending"))
        .exec(db)
        .await?;
    Event::on(ctx, "account.closed", Some(ctx.account_id()))
        .before(serde_json::json!({ "status": before }))
        .after(serde_json::json!({ "status": "closed" }))
        .record(db)
        .await?;
    Ok(())
}

// ---------- child policy ----------

fn default_policy() -> ChildPolicyDto {
    ChildPolicyDto {
        withdraw_approvals: 2,
        beneficiary_view_age: 14,
        transfer_age: 18,
        transfer_notice_days: 90,
        target_amount: None,
        monthly_contribution: None,
    }
}

async fn policy_response(
    db: &impl ConnectionTrait,
    account: &accounts::Model,
    viewer: &[Uuid],
) -> ApiResult<ChildPolicyResponse> {
    let policy = child_account_policies::Entity::find_by_id(account.id)
        .one(db)
        .await?
        .map(|p| ChildPolicyDto {
            withdraw_approvals: p.withdraw_approvals,
            beneficiary_view_age: p.beneficiary_view_age,
            transfer_age: p.transfer_age,
            transfer_notice_days: p.transfer_notice_days,
            target_amount: p.target_amount,
            monthly_contribution: p.monthly_contribution,
        })
        .unwrap_or_else(default_policy);
    let guardian_ids: Vec<Uuid> = guardianships::Entity::find()
        .filter(guardianships::Column::AccountId.eq(account.id))
        .filter(guardianships::Column::Until.is_null())
        .all(db)
        .await?
        .into_iter()
        .map(|g| g.guardian_person_id)
        .collect();
    let people = persons_by_id(db, guardian_ids.iter().copied().chain(account.beneficiary_person_id)).await?;
    let beneficiary = account.beneficiary_person_id.and_then(|id| people.get(&id));
    Ok(ChildPolicyResponse {
        policy,
        beneficiary_age: beneficiary.and_then(|p| p.birth_date).map(|b| age_on(b, Utc::now().date_naive())),
        beneficiary: beneficiary.map(PersonRef::from),
        guardians: guardian_ids.iter().filter_map(|id| people.get(id)).map(PersonRef::from).collect(),
        pending_change: approvals::pending_for(db, account.id, ACTION_CHILD_POLICY, viewer).await?.map(Box::new),
    })
}

/// The rules of a child account.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/child-policy",
    operation_id = "getChildPolicy",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto figlio")),
    responses(
        (status = 200, description = "Regole del conto figlio", body = ChildPolicyResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.view` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato o non è un conto figlio", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn get_policy(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<ChildPolicyResponse>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    if ctx.account.kind != "child" {
        return Err(ApiError::NotFound("child policy"));
    }
    Ok(Json(policy_response(&state.db, &ctx.account, &[ctx.person_id()]).await?))
}

/// With one live guardian the policy applies at once (200); with more, every guardian must approve (202 with the
/// approval request, applied by [`apply_policy`] when the last one signs).
#[utoipa::path(
    put,
    path = "/accounts/{account_id}/child-policy",
    operation_id = "putChildPolicy",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto figlio")),
    request_body = ChildPolicyDto,
    responses(
        (status = 200, description = "Regole applicate (un solo tutore)", body = ChildPolicyResponse),
        (status = 202, description = "Richiesta di approvazione aperta per gli altri tutori", body = approvals::ApprovalDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.manage` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato o non è un conto figlio", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso, o richiesta già in attesa", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn put_policy(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<ChildPolicyDto>,
) -> ApiResult<Outcome<ChildPolicyResponse>> {
    req.validate()?;
    if req.beneficiary_view_age > req.transfer_age {
        return Err(invalid(
            "beneficiaryViewAge",
            "range",
            "L'età per vedere il conto non può superare quella del trasferimento",
        ));
    }
    for (field, v) in [("targetAmount", req.target_amount), ("monthlyContribution", req.monthly_contribution)] {
        if v.is_some_and(|v| v < Decimal::ZERO) {
            return Err(invalid(field, "range", "L'importo non può essere negativo"));
        }
    }
    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    if ctx.account.kind != "child" {
        return Err(ApiError::NotFound("child policy"));
    }
    ctx.require(Permission::AccountManage)?;
    ctx.require_writable()?;

    let guardians = holders(&txn, account_id).await?;
    if guardians.len() > 1 {
        let request = approvals::create(
            &txn,
            &ctx,
            &user,
            NewRequest {
                action: ACTION_CHILD_POLICY,
                subject_id: None,
                payload: serde_json::json!({ "policy": req }),
                approvers: guardians.iter().map(|(_, p)| p.id).collect(),
                summary: format!("Nuove regole per il conto {}", ctx.account.name),
            },
        )
        .await?;
        txn.commit().await?;
        return Ok(Outcome::pending(request));
    }
    apply_policy(&txn, &ctx, &req).await?;
    let out = policy_response(&txn, &ctx.account, &[ctx.person_id()]).await?;
    txn.commit().await?;
    Ok(Outcome::Applied(out))
}

/// Write the child-account policy (upsert) and record it in the audit log.
pub async fn apply_policy(db: &impl ConnectionTrait, ctx: &authz::AccountCtx, req: &ChildPolicyDto) -> ApiResult<()> {
    let account_id = ctx.account_id();
    let existing = child_account_policies::Entity::find_by_id(account_id).one(db).await?;
    let before = existing.clone();
    let model = child_account_policies::ActiveModel {
        account_id: Set(account_id),
        withdraw_approvals: Set(req.withdraw_approvals),
        beneficiary_view_age: Set(req.beneficiary_view_age),
        transfer_age: Set(req.transfer_age),
        transfer_notice_days: Set(req.transfer_notice_days),
        target_amount: Set(req.target_amount),
        monthly_contribution: Set(req.monthly_contribution),
    };
    if existing.is_some() {
        model.update(db).await?
    } else {
        model.insert(db).await?
    };
    Event::on(ctx, "child_policy.updated", Some(account_id)).before(before).after(req).record(db).await?;
    Ok(())
}

// ---------- audit ----------

/// The account's history, newest first (`?limit=`, default 50, max 200).
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/audit",
    operation_id = "listAccountAudit",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), AuditQuery),
    responses(
        (status = 200, description = "Storico del conto, dal più recente", body = Vec<AuditEventDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.view` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn audit_log(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<AuditQuery>,
) -> ApiResult<Json<Vec<AuditEventDto>>> {
    let db = &state.db;
    let ctx = authz::account(db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let rows = audit_events::Entity::find()
        .filter(audit_events::Column::AccountId.eq(account_id))
        .order_by_desc(audit_events::Column::CreatedAt)
        .order_by_desc(audit_events::Column::Id)
        .limit(q.limit.unwrap_or(50).clamp(1, 200))
        .all(db)
        .await?;
    let people = persons_by_id(db, rows.iter().filter_map(|e| e.actor_person_id)).await?;
    Ok(Json(
        rows.into_iter()
            .map(|e| AuditEventDto {
                id: e.id,
                actor: e.actor_person_id.and_then(|id| people.get(&id)).map(PersonRef::from),
                action: e.action,
                actor_kind: e.actor_kind,
                subject_id: e.subject_id,
                before: e.before,
                after: e.after,
                created_at: e.created_at,
            })
            .collect(),
    ))
}
