//! Members (grants) and ownership shares of an account (8.4 "Membri e permessi", "Quote e tasse").
//!
//! - Access and ownership are separate: a grant never implies a share and vice versa.
//! - Owners and co-owners manage every grant; other managers (guardians, overrides) only viewers.
//! - Restricting another holder needs their consent: the change becomes a `grant.restrict` request.
//! - An account always keeps at least one holder.
//! - Shares sum to exactly 10000 bp; with several holders a change is a `shares.update` request.

use std::collections::HashSet;

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{account_grants, guardianships, ownership_shares, persons};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, Set, TransactionTrait,
    sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{
    approvals::{self, ACTION_RESTRICT, ACTION_SHARES, ApprovalDto, NewRequest},
    notifications::notify,
    shared::{
        LAST_HOLDER, NOT_IN_HOUSEHOLD, Outcome, ROLE_NOT_ALLOWED, current_shares, double_option, holders, invalid,
        live_grants, validate_future, validate_overrides,
    },
};
use crate::{
    audit::Event,
    auth::AuthUser,
    authz::{self, AccountCtx, Permission, Role},
    domain::format as fmt,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/members", get(list_members))
        .route("/accounts/{account_id}/grants/{grant_id}", patch(update_grant).delete(revoke_grant))
        .route("/accounts/{account_id}/shares", get(get_shares).put(put_shares))
}

// ---------- DTOs ----------

/// A person with access to the account (a grant), with their role, permissions and share.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AccountMember)]
pub struct MemberDto {
    pub grant_id: Uuid,
    pub person_id: Uuid,
    #[schema(example = "Mario Rossi")]
    pub display_name: String,
    #[schema(example = "MR")]
    pub initials: String,
    #[schema(example = "primary")]
    pub color: String,
    /// `adult` or `minor`.
    #[schema(example = "adult")]
    pub person_kind: String,
    /// `admin`, `member` or `external`.
    #[schema(example = "admin")]
    pub household_role: String,
    pub has_login: bool,
    pub is_me: bool,
    /// `owner`, `co_owner`, `viewer`, `guardian` or `beneficiary`.
    #[schema(value_type = String, example = "co_owner")]
    pub role: Role,
    /// Owner, co-owner or guardian: decides together with the other holders.
    pub is_holder: bool,
    /// Effective permissions, such as `account.view` or `plan.approve`.
    #[schema(value_type = Vec<String>, example = json!(["account.view", "balance.view"]))]
    pub permissions: Vec<Permission>,
    /// Changes to the role's defaults: `{ "<permission>": true | false }`.
    #[schema(value_type = Object, example = json!({ "plan.edit": false }))]
    pub permission_overrides: Value,
    /// EUR above which the member's actions need approval.
    pub approval_threshold: Option<Decimal>,
    pub expires_at: Option<DateTime<FixedOffset>>,
    /// Current ownership share in basis points (10000 = 100%), when the person owns part of the account.
    #[schema(example = 5000)]
    pub share_bp: Option<i32>,
    pub granted_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = OwnershipShare)]
pub struct ShareDto {
    pub person_id: Uuid,
    #[schema(example = "Mario Rossi")]
    pub display_name: String,
    #[schema(example = "MR")]
    pub initials: String,
    #[schema(example = "primary")]
    pub color: String,
    /// Basis points (10000 = 100%).
    #[schema(example = 5000)]
    pub share_bp: i32,
    pub valid_from: chrono::NaiveDate,
}

/// The ownership shares in force today.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = OwnershipShares)]
pub struct SharesResponse {
    pub shares: Vec<ShareDto>,
    /// A share change waiting for the other holders, if any.
    pub pending: Option<ApprovalDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = OwnershipShareInput)]
pub struct ShareInput {
    pub person_id: Uuid,
    /// Basis points, 0 to 10000.
    #[validate(range(min = 0, max = 10000, message = "La quota deve essere tra 0% e 100%"))]
    #[schema(minimum = 0, maximum = 10000, example = 5000)]
    pub share_bp: i32,
}

/// The new split: distinct people of the household, summing to exactly 10000 bp.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PutOwnershipShares)]
pub struct PutSharesRequest {
    #[validate(length(min = 1, max = 20, message = "Indica da 1 a 20 quote"), nested)]
    #[schema(min_items = 1, max_items = 20)]
    pub shares: Vec<ShareInput>,
}

/// Only the fields sent change; `null` clears `expiresAt` or `approvalThreshold`.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateGrant)]
pub struct GrantPatch {
    /// A role the account kind allows: `co_owner` (joint), `guardian` or `beneficiary` (child), `viewer`.
    #[schema(example = "viewer")]
    pub role: Option<String>,
    /// `{ "<permission>": true | false }` with known permission keys.
    #[schema(value_type = Option<Object>, example = json!({ "plan.edit": false }))]
    pub permission_overrides: Option<Value>,
    /// In the future; `null` for no expiry.
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<DateTime<FixedOffset>>)]
    pub expires_at: Option<Option<DateTime<FixedOffset>>>,
    /// EUR, not negative; `null` for no threshold.
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<f64>)]
    pub approval_threshold: Option<Option<Decimal>>,
}

/// The editable part of a grant, before and after a change (also the `grant.restrict` payload).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrantState {
    pub role: String,
    pub permission_overrides: Value,
    pub expires_at: Option<DateTime<FixedOffset>>,
    pub approval_threshold: Option<Decimal>,
}

impl GrantState {
    fn of(g: &account_grants::Model) -> Self {
        Self {
            role: g.role.clone(),
            permission_overrides: g.permission_overrides.clone(),
            expires_at: g.expires_at,
            approval_threshold: g.approval_threshold,
        }
    }

    fn with(&self, patch: GrantPatch) -> Self {
        Self {
            role: patch.role.unwrap_or_else(|| self.role.clone()),
            permission_overrides: patch.permission_overrides.unwrap_or_else(|| self.permission_overrides.clone()),
            expires_at: patch.expires_at.unwrap_or(self.expires_at),
            approval_threshold: patch.approval_threshold.unwrap_or(self.approval_threshold),
        }
    }

    fn role(&self) -> Option<Role> {
        Role::parse(&self.role)
    }
}

/// Does going from `old` to `new` take anything away (role, permissions, time, autonomy)?
pub fn is_restriction(old: &GrantState, new: &GrantState) -> bool {
    let (Some(old_role), Some(new_role)) = (old.role(), new.role()) else {
        return true;
    };
    if old_role.is_holder() && !new_role.is_holder() {
        return true;
    }
    let before = authz::effective_permissions(old_role, &old.permission_overrides);
    let after = authz::effective_permissions(new_role, &new.permission_overrides);
    if before.iter().any(|p| !after.contains(p)) {
        return true;
    }
    let shorter = match (old.expires_at, new.expires_at) {
        (_, None) => false,
        (None, Some(_)) => true,
        (Some(o), Some(n)) => n < o,
    };
    let stricter = match (old.approval_threshold, new.approval_threshold) {
        (_, None) => false,
        (None, Some(_)) => true,
        (Some(o), Some(n)) => n < o,
    };
    shorter || stricter
}

/// Roles a grant can take on an account of `kind` (`owner` only comes from creating the account).
pub fn assignable_roles(kind: &str) -> &'static [&'static str] {
    match kind {
        "child" => &["guardian", "viewer", "beneficiary"],
        "joint" => &["co_owner", "viewer"],
        _ => &["viewer"],
    }
}

/// Only owners and co-owners manage holders; other managers (guardians, overrides) manage viewers only.
fn may_manage(ctx: &AccountCtx, target_role: &str) -> bool {
    matches!(ctx.role, Role::Owner | Role::CoOwner) || target_role == "viewer"
}

// ---------- members ----------

/// Everyone with live access to the account.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/members",
    operation_id = "listAccountMembers",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Membri del conto", body = Vec<MemberDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.view` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list_members(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<MemberDto>>> {
    let db = &state.db;
    let ctx = authz::account(db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let shares = current_shares(db, account_id).await?;
    let members =
        live_grants(db, account_id).await?.into_iter().filter_map(|(g, p)| member_dto(&ctx, g, p, &shares)).collect();
    Ok(Json(members))
}

fn member_dto(
    ctx: &AccountCtx,
    g: account_grants::Model,
    p: persons::Model,
    shares: &[ownership_shares::Model],
) -> Option<MemberDto> {
    let role = Role::parse(&g.role)?;
    Some(MemberDto {
        grant_id: g.id,
        person_id: p.id,
        is_me: p.id == ctx.person_id(),
        has_login: p.user_id.is_some(),
        share_bp: shares.iter().find(|s| s.person_id == p.id).map(|s| s.share_bp),
        display_name: p.display_name,
        initials: p.initials,
        color: p.color,
        person_kind: p.kind,
        household_role: p.household_role,
        role,
        is_holder: role.is_holder(),
        permissions: authz::effective_permissions(role, &g.permission_overrides),
        permission_overrides: g.permission_overrides,
        approval_threshold: g.approval_threshold,
        expires_at: g.expires_at,
        granted_at: g.created_at,
    })
}

async fn find_grant(db: &impl ConnectionTrait, account_id: Uuid, grant_id: Uuid) -> ApiResult<account_grants::Model> {
    account_grants::Entity::find_by_id(grant_id)
        .one(db)
        .await?
        .filter(|g| g.account_id == account_id && g.status == "active")
        .ok_or(ApiError::NotFound("grant"))
}

/// Change a member's role, permissions, expiry or threshold. Restricting another holder needs their consent, so it
/// opens a `grant.restrict` request (202, strong auth).
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/grants/{grant_id}",
    operation_id = "updateGrant",
    tag = "households",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("grant_id" = Uuid, Path, description = "Accesso del membro"),
    ),
    request_body = GrantPatch,
    responses(
        (status = 200, description = "Accesso aggiornato", body = MemberDto),
        (status = 202, description = "Restrizione di un titolare: richiesta di approvazione aperta", body = ApprovalDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `members.manage` mancante, oppure `strong_auth_required`", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o accesso non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso, ultimo titolare, o richiesta già in attesa", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi (ruolo, permessi, scadenza, soglia)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update_grant(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, grant_id)): Path<(Uuid, Uuid)>,
    Json(patch): Json<GrantPatch>,
) -> ApiResult<Outcome<MemberDto>> {
    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    ctx.require(Permission::MembersManage)?;
    ctx.require_writable()?;
    let grant = find_grant(&txn, account_id, grant_id).await?;

    if let Some(role) = &patch.role
        && role != &grant.role
        && !assignable_roles(&ctx.account.kind).contains(&role.as_str())
    {
        return Err(invalid("role", "not_assignable", ROLE_NOT_ALLOWED));
    }
    if let Some(overrides) = &patch.permission_overrides {
        validate_overrides(overrides)?;
    }
    if let Some(Some(t)) = patch.approval_threshold
        && t < Decimal::ZERO
    {
        return Err(invalid("approvalThreshold", "range", "La soglia non può essere negativa"));
    }
    if let Some(at) = patch.expires_at {
        validate_future("expiresAt", at)?;
    }

    let before = GrantState::of(&grant);
    let after = before.with(patch);
    if !may_manage(&ctx, &before.role) || !may_manage(&ctx, &after.role) {
        return Err(ApiError::forbidden(Permission::MembersManage.key()));
    }
    if after == before {
        let shares = current_shares(&txn, account_id).await?;
        let person = persons_of(&txn, grant.person_id).await?;
        txn.commit().await?;
        return member_dto(&ctx, grant, person, &shares).map(Outcome::Applied).ok_or(ApiError::NotFound("grant"));
    }

    // Never leave the account without a holder that will still be there.
    let target_is_holder = before.role().is_some_and(Role::is_holder);
    let stays_holder = after.role().is_some_and(Role::is_holder) && after.expires_at.is_none();
    if target_is_holder && !stays_holder {
        let others = holders(&txn, account_id).await?;
        if !others.iter().any(|(g, _)| g.id != grant.id && g.expires_at.is_none()) {
            return Err(ApiError::Conflict(LAST_HOLDER.into()));
        }
    }

    // Restricting another holder needs their consent.
    if target_is_holder && grant.person_id != ctx.person_id() && is_restriction(&before, &after) {
        user.require_strong_auth()?;
        let approvers = vec![ctx.person_id(), grant.person_id];
        let summary = format!("{} · modifica dei tuoi permessi", ctx.account.name);
        let payload = serde_json::json!({ "before": before, "after": after });
        let request = approvals::create(
            &txn,
            &ctx,
            &user,
            NewRequest { action: ACTION_RESTRICT, subject_id: Some(grant.id), payload, approvers, summary },
        )
        .await?;
        txn.commit().await?;
        return Ok(Outcome::pending(request));
    }

    apply_grant_state(&txn, &ctx, grant.id, &after).await?;
    let updated = find_grant(&txn, account_id, grant.id).await?;
    let shares = current_shares(&txn, account_id).await?;
    let person = persons_of(&txn, updated.person_id).await?;
    if person.id != ctx.person_id() {
        let body = format!("{} · i tuoi permessi sono cambiati", ctx.account.name);
        notify(&txn, person.id, "Permessi aggiornati", &body, Some(&format!("/accounts/{account_id}/members"))).await?;
    }
    txn.commit().await?;
    member_dto(&ctx, updated, person, &shares).map(Outcome::Applied).ok_or(ApiError::NotFound("grant"))
}

async fn persons_of(db: &impl ConnectionTrait, person_id: Uuid) -> ApiResult<persons::Model> {
    persons::Entity::find_by_id(person_id).one(db).await?.ok_or(ApiError::NotFound("person"))
}

/// Write the new state of a grant (directly or once a `grant.restrict` request is approved).
pub async fn apply_grant_state(
    db: &impl ConnectionTrait,
    ctx: &AccountCtx,
    grant_id: Uuid,
    state: &GrantState,
) -> ApiResult<()> {
    let grant = account_grants::Entity::find_by_id(grant_id)
        .one(db)
        .await?
        .filter(|g| g.account_id == ctx.account_id() && g.status == "active")
        .ok_or_else(|| ApiError::Conflict("Questo accesso non è più attivo".into()))?;
    let before = GrantState::of(&grant);
    let (account_id, person_id) = (grant.account_id, grant.person_id);
    let mut active = grant.into_active_model();
    active.role = Set(state.role.clone());
    active.permission_overrides = Set(state.permission_overrides.clone());
    active.expires_at = Set(state.expires_at);
    active.approval_threshold = Set(state.approval_threshold);
    active.update(db).await?;
    sync_guardianship(db, account_id, person_id, before.role == "guardian", state.role == "guardian").await?;
    Event::on(ctx, "grant.updated", Some(grant_id)).before(&before).after(state).record(db).await?;
    Ok(())
}

/// Keep `guardianships` in step with guardian grants.
pub async fn sync_guardianship(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    person_id: Uuid,
    was: bool,
    is: bool,
) -> ApiResult<()> {
    let today = Utc::now().date_naive();
    if is && !was {
        guardianships::Entity::delete_many()
            .filter(guardianships::Column::AccountId.eq(account_id))
            .filter(guardianships::Column::GuardianPersonId.eq(person_id))
            .exec(db)
            .await?;
        guardianships::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account_id),
            guardian_person_id: Set(person_id),
            since: Set(today),
            until: Set(None),
        }
        .insert(db)
        .await?;
    } else if was && !is {
        guardianships::Entity::update_many()
            .col_expr(guardianships::Column::Until, Expr::value(today))
            .filter(guardianships::Column::AccountId.eq(account_id))
            .filter(guardianships::Column::GuardianPersonId.eq(person_id))
            .filter(guardianships::Column::Until.is_null())
            .exec(db)
            .await?;
    }
    Ok(())
}

/// Remove a member, or leave the account (anyone may leave; removing others needs `members.manage`).
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/grants/{grant_id}",
    operation_id = "revokeGrant",
    tag = "households",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("grant_id" = Uuid, Path, description = "Accesso del membro"),
    ),
    responses(
        (status = 204, description = "Accesso revocato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `members.manage` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o accesso non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso, ultimo titolare, o titolare con una quota", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn revoke_grant(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, grant_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    let grant = find_grant(&txn, account_id, grant_id).await?;
    let leaving = grant.person_id == ctx.person_id();
    // Anyone may leave an account; removing someone else needs members.manage.
    if !leaving {
        ctx.require(Permission::MembersManage)?;
        if !may_manage(&ctx, &grant.role) {
            return Err(ApiError::forbidden(Permission::MembersManage.key()));
        }
    }
    ctx.require_writable()?;

    if Role::parse(&grant.role).is_some_and(Role::is_holder) {
        let others = holders(&txn, account_id).await?;
        if !others.iter().any(|(g, _)| g.id != grant.id) {
            return Err(ApiError::Conflict(LAST_HOLDER.into()));
        }
        // A holder who owns part of the account is not removed silently: change the shares first (split).
        let owns =
            current_shares(&txn, account_id).await?.iter().any(|s| s.person_id == grant.person_id && s.share_bp > 0);
        if owns {
            return Err(ApiError::Conflict("Questa persona ha una quota del conto: cambia prima le quote".into()));
        }
    }

    let (person_id, was_guardian) = (grant.person_id, grant.role == "guardian");
    let before = GrantState::of(&grant);
    let mut active = grant.into_active_model();
    active.status = Set("revoked".into());
    active.revoked_at = Set(Some(Utc::now().into()));
    active.update(&txn).await?;
    sync_guardianship(&txn, account_id, person_id, was_guardian, false).await?;
    Event::on(&ctx, "grant.revoked", Some(grant_id)).before(&before).record(&txn).await?;
    if !leaving {
        let body = format!("Non hai più accesso a {}", ctx.account.name);
        notify(&txn, person_id, "Accesso revocato", &body, None).await?;
    }
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- shares ----------

async fn shares_response(db: &impl ConnectionTrait, account_id: Uuid, viewer: Uuid) -> ApiResult<SharesResponse> {
    let shares = current_shares(db, account_id).await?;
    let people = super::shared::persons_by_id(db, shares.iter().map(|s| s.person_id)).await?;
    Ok(SharesResponse {
        shares: shares
            .into_iter()
            .filter_map(|s| {
                let p = people.get(&s.person_id)?;
                Some(ShareDto {
                    person_id: p.id,
                    display_name: p.display_name.clone(),
                    initials: p.initials.clone(),
                    color: p.color.clone(),
                    share_bp: s.share_bp,
                    valid_from: s.valid_from,
                })
            })
            .collect(),
        pending: approvals::pending_for(db, account_id, ACTION_SHARES, &[viewer]).await?,
    })
}

/// The ownership shares in force today and any change awaiting approval.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/shares",
    operation_id = "getOwnershipShares",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Quote di proprietà", body = SharesResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.view` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn get_shares(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<SharesResponse>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    Ok(Json(shares_response(&state.db, account_id, ctx.person_id()).await?))
}

/// Check a proposed split: exactly 10000 bp, distinct people, all from the account's household.
pub fn validate_split(shares: &[ShareInput]) -> ApiResult<()> {
    let total: i64 = shares.iter().map(|s| i64::from(s.share_bp)).sum();
    if total != 10_000 {
        return Err(invalid("shares", "sum", "Le quote devono sommare al 100%"));
    }
    let distinct: HashSet<Uuid> = shares.iter().map(|s| s.person_id).collect();
    if distinct.len() != shares.len() {
        return Err(invalid("shares", "duplicate", "Ogni persona può comparire una sola volta"));
    }
    Ok(())
}

/// Set the ownership split from today (owners and co-owners, strong auth). With several holders it becomes a
/// `shares.update` request (202).
#[utoipa::path(
    put,
    path = "/accounts/{account_id}/shares",
    operation_id = "putOwnershipShares",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = PutSharesRequest,
    responses(
        (status = 200, description = "Quote applicate (un solo titolare)", body = SharesResponse),
        (status = 202, description = "Richiesta di approvazione aperta per gli altri titolari", body = ApprovalDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.manage` o `shares.edit` mancante, oppure `strong_auth_required`", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso, o richiesta già in attesa", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Quote non valide (somma diversa dal 100%, persone ripetute o fuori dalla famiglia)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn put_shares(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<PutSharesRequest>,
) -> ApiResult<Outcome<SharesResponse>> {
    req.validate()?;
    validate_split(&req.shares)?;
    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    ctx.require(Permission::AccountManage)?;
    // Ownership is decided by the co-owners; guardians do not move a child's share.
    if !matches!(ctx.role, Role::Owner | Role::CoOwner) {
        return Err(ApiError::forbidden("shares.edit"));
    }
    ctx.require_writable()?;
    user.require_strong_auth()?;

    let ids: Vec<Uuid> = req.shares.iter().map(|s| s.person_id).collect();
    let found = persons::Entity::find()
        .filter(persons::Column::Id.is_in(ids))
        .filter(persons::Column::HouseholdId.eq(ctx.household_id()))
        .all(&txn)
        .await?;
    if found.len() != req.shares.len() {
        return Err(invalid("shares", "unknown_person", NOT_IN_HOUSEHOLD));
    }

    let holders = holders(&txn, account_id).await?;
    if holders.len() <= 1 {
        apply_shares(&txn, &ctx, &req.shares).await?;
        let out = shares_response(&txn, account_id, ctx.person_id()).await?;
        txn.commit().await?;
        return Ok(Outcome::Applied(out));
    }
    let summary = format!(
        "{} · nuove quote: {}",
        ctx.account.name,
        req.shares
            .iter()
            .map(|s| {
                let name = found.iter().find(|p| p.id == s.person_id).map_or("?", |p| p.display_name.as_str());
                format!("{name} {}", fmt::pct(Decimal::from(s.share_bp) / Decimal::ONE_HUNDRED))
            })
            .collect::<Vec<_>>()
            .join(", ")
    );
    let request = approvals::create(
        &txn,
        &ctx,
        &user,
        NewRequest {
            action: ACTION_SHARES,
            subject_id: None,
            payload: serde_json::json!({ "shares": req.shares }),
            approvers: holders.iter().map(|(_, p)| p.id).collect(),
            summary,
        },
    )
    .await?;
    txn.commit().await?;
    Ok(Outcome::pending(request))
}

/// Replace the shares in force from today. Earlier periods are closed, not rewritten (no retroactive changes).
pub async fn apply_shares(db: &impl ConnectionTrait, ctx: &AccountCtx, shares: &[ShareInput]) -> ApiResult<()> {
    let account_id = ctx.account_id();
    let today = Utc::now().date_naive();
    let before: Vec<(Uuid, i32)> =
        current_shares(db, account_id).await?.into_iter().map(|s| (s.person_id, s.share_bp)).collect();
    // Rows that started today are superseded outright; older ones end today.
    ownership_shares::Entity::delete_many()
        .filter(ownership_shares::Column::AccountId.eq(account_id))
        .filter(ownership_shares::Column::ValidTo.is_null())
        .filter(ownership_shares::Column::ValidFrom.gte(today))
        .exec(db)
        .await?;
    ownership_shares::Entity::update_many()
        .col_expr(ownership_shares::Column::ValidTo, Expr::value(today))
        .filter(ownership_shares::Column::AccountId.eq(account_id))
        .filter(ownership_shares::Column::ValidTo.is_null())
        .exec(db)
        .await?;
    for s in shares.iter().filter(|s| s.share_bp > 0) {
        ownership_shares::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(account_id),
            person_id: Set(s.person_id),
            share_bp: Set(s.share_bp),
            valid_from: Set(today),
            valid_to: Set(None),
        }
        .insert(db)
        .await?;
    }
    let as_json = |v: &[(Uuid, i32)]| {
        v.iter().map(|(p, bp)| serde_json::json!({ "personId": p, "shareBp": bp })).collect::<Vec<_>>()
    };
    let after: Vec<(Uuid, i32)> = shares.iter().map(|s| (s.person_id, s.share_bp)).collect();
    Event::on(ctx, "shares.updated", Some(account_id))
        .before(as_json(&before))
        .after(as_json(&after))
        .record(db)
        .await?;
    Ok(())
}

/// Give `new_bp` to a newcomer and scale the existing shares to the remainder (largest remainder, exact sum).
pub fn rescale(existing: &[(Uuid, i32)], newcomer: Uuid, new_bp: i32) -> Vec<(Uuid, i32)> {
    let remainder = 10_000 - new_bp;
    let others: Vec<(Uuid, i32)> = existing.iter().copied().filter(|(p, _)| *p != newcomer).collect();
    let total: i64 = others.iter().map(|(_, bp)| i64::from(*bp)).sum();
    let mut out: Vec<(Uuid, i32)> = Vec::new();
    if total > 0 && remainder > 0 {
        let mut scaled: Vec<(Uuid, i32, i64)> = others
            .iter()
            .map(|(p, bp)| {
                let exact = i64::from(*bp) * i64::from(remainder);
                (*p, (exact / total) as i32, exact % total)
            })
            .collect();
        let mut left = remainder - scaled.iter().map(|(_, bp, _)| bp).sum::<i32>();
        let mut order: Vec<usize> = (0..scaled.len()).collect();
        order.sort_by(|a, b| scaled[*b].2.cmp(&scaled[*a].2));
        for i in order {
            if left == 0 {
                break;
            }
            scaled[i].1 += 1;
            left -= 1;
        }
        out.extend(scaled.into_iter().map(|(p, bp, _)| (p, bp)));
    } else if remainder > 0 {
        // Nobody owned anything yet: the newcomer gets everything they were offered, the rest is unassigned.
        return vec![(newcomer, 10_000)];
    }
    out.push((newcomer, new_bp));
    out.retain(|(_, bp)| *bp > 0);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn state(role: &str) -> GrantState {
        GrantState { role: role.into(), permission_overrides: json!({}), expires_at: None, approval_threshold: None }
    }

    #[test]
    fn restriction_detection() {
        let co = state("co_owner");
        assert!(is_restriction(&co, &state("viewer")));
        assert!(is_restriction(&co, &GrantState { permission_overrides: json!({ "plan.edit": false }), ..co.clone() }));
        assert!(is_restriction(&co, &GrantState { approval_threshold: Some(Decimal::from(500)), ..co.clone() }));
        assert!(is_restriction(&co, &GrantState { expires_at: Some(Utc::now().into()), ..co.clone() }));
        assert!(!is_restriction(&state("viewer"), &co));
        let restricted = GrantState { permission_overrides: json!({ "plan.edit": false }), ..co.clone() };
        assert!(!is_restriction(&restricted, &co));
    }

    #[test]
    fn split_must_be_exact() {
        let (a, b) = (Uuid::now_v7(), Uuid::now_v7());
        let s = |p, bp| ShareInput { person_id: p, share_bp: bp };
        assert!(validate_split(&[s(a, 6000), s(b, 4000)]).is_ok());
        assert!(validate_split(&[s(a, 6000), s(b, 3999)]).is_err());
        assert!(validate_split(&[s(a, 5000), s(a, 5000)]).is_err());
    }

    #[test]
    fn rescale_keeps_the_sum_exact() {
        let (a, b, c) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        assert_eq!(rescale(&[(a, 10_000)], b, 5000), vec![(a, 5000), (b, 5000)]);
        let out = rescale(&[(a, 5000), (b, 5000)], c, 3333);
        assert_eq!(out.iter().map(|(_, bp)| bp).sum::<i32>(), 10_000);
        assert_eq!(out.last(), Some(&(c, 3333)));
        assert_eq!(rescale(&[(a, 10_000)], b, 10_000), vec![(b, 10_000)]);
        assert_eq!(rescale(&[(a, 10_000)], b, 0), vec![(a, 10_000)]);
    }

    #[test]
    fn roles_per_account_kind() {
        assert!(assignable_roles("joint").contains(&"co_owner"));
        assert!(!assignable_roles("personal").contains(&"co_owner"));
        assert!(assignable_roles("child").contains(&"guardian"));
    }
}
