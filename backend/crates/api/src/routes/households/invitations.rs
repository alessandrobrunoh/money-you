//! Invitations (8.5): an emailed, single-use link that grants a role on one account.
//!
//! - Only the token's SHA-256 is stored; the plain token is returned once, to the inviter, and emailed to the
//!   invitee (Italian template `mail::templates::invitation`, link `{PUBLIC_APP_URL}/invitations/{token}`) through
//!   the outbox. An invitee who already has an account also gets an in-app notification.
//! - The public preview shows who invites to what, never amounts.
//! - Accepting needs a signed-in user whose email matches the invitation.
//! - A share can be offered only by a sole holder (it changes their own share); existing shares are rescaled.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{delete, get, post},
};
use chrono::{DateTime, Datelike, Duration, FixedOffset, TimeZone, Utc};
use entity::{account_grants, accounts, households, invitations, persons, users};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{
    members::{ShareInput, apply_shares, rescale, sync_guardianship},
    notifications::notify,
    shared::{
        AccountDto, PersonRef, ROLE_NOT_ALLOWED, account_dto, account_status_message, current_shares, holders,
        household_name, invalid, persons_by_id, user_persons, validate_future, validate_overrides,
    },
};
use crate::{
    audit::{Actor, Event},
    auth::{AuthUser, tokens},
    authz::{self, AccountCtx, Permission, Role},
    domain::setup,
    error::{ApiError, ApiResult},
    mail,
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/invitations", get(list).post(create))
        .route("/accounts/{account_id}/invitations/{invitation_id}", delete(revoke))
        .route("/invitations/{token}", get(preview))
        .route("/invitations/{token}/accept", post(accept))
        .route("/invitations/{token}/decline", post(decline))
}

pub const DEFAULT_INVITE_DAYS: i64 = 7;

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct NewInvitation {
    #[validate(
        email(message = "Indirizzo email non valido"),
        length(max = 254, message = "Indirizzo email troppo lungo")
    )]
    #[schema(format = "email", example = "anna.bianchi@example.com", max_length = 254)]
    pub email: String,
    /// `co_owner` (joint accounts), `viewer`, `guardian` (child accounts). Only owners and co-owners offer more
    /// than `viewer`.
    #[schema(example = "viewer")]
    pub role: String,
    /// `{ "<permission>": true | false }` with known permission keys.
    #[serde(default)]
    #[schema(value_type = Option<Object>, example = json!({ "reports.view": false }))]
    pub permission_overrides: Option<Value>,
    /// Ownership share offered to a `co_owner`, in basis points; only a sole holder can offer one.
    #[validate(range(min = 0, max = 10000, message = "La quota deve essere tra 0% e 100%"))]
    #[schema(minimum = 0, maximum = 10000, example = 5000)]
    pub share_bp: Option<i32>,
    /// Access expiry preset from 8.5: `never` (default), `30d` or `fiscal` (end of the calendar year).
    #[schema(example = "never")]
    pub access_expiry: Option<String>,
    /// Explicit access expiry, in the future; wins over `accessExpiry`.
    pub access_expires_at: Option<DateTime<FixedOffset>>,
    /// How long the link stays valid (default 7 days).
    #[validate(range(min = 1, max = 30, message = "Il link può durare da 1 a 30 giorni"))]
    #[schema(minimum = 1, maximum = 30, example = 7)]
    pub invite_expires_in_days: Option<i64>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Invitation)]
pub struct InvitationDto {
    pub id: Uuid,
    pub account_id: Uuid,
    #[schema(format = "email", example = "anna.bianchi@example.com")]
    pub email: String,
    #[schema(example = "viewer")]
    pub role: String,
    #[schema(value_type = Object)]
    pub permission_overrides: Value,
    pub share_bp: Option<i32>,
    pub access_expires_at: Option<DateTime<FixedOffset>>,
    pub invite_expires_at: DateTime<FixedOffset>,
    /// `pending`, `accepted`, `declined`, `revoked` or `expired`.
    #[schema(example = "pending")]
    pub status: String,
    pub invited_by: Option<PersonRef>,
    pub created_at: DateTime<FixedOffset>,
}

/// The new invitation with its secret token, returned only once.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreatedInvitation {
    #[serde(flatten)]
    pub invitation: InvitationDto,
    /// The secret for the invitation link. Shown only now; the server keeps a hash.
    pub token: String,
    /// App route that opens the invitation.
    #[schema(example = "/invitations/{token}")]
    pub link: String,
}

/// Who invites to what, without amounts: enough to decide whether to accept.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct InvitationPreview {
    #[schema(example = "Famiglia Rossi")]
    pub household_name: String,
    #[schema(example = "Conto cointestato")]
    pub account_name: String,
    /// `personal`, `joint`, `child` or `sandbox`.
    #[schema(example = "joint")]
    pub account_kind: String,
    #[schema(example = "co_owner")]
    pub role: String,
    pub inviter: Option<PersonRef>,
    #[schema(format = "email", example = "anna.bianchi@example.com")]
    pub email: String,
    /// `pending`, `accepted`, `declined`, `revoked` or `expired`.
    #[schema(example = "pending")]
    pub status: String,
    pub invite_expires_at: DateTime<FixedOffset>,
}

fn status_of(inv: &invitations::Model) -> String {
    if inv.status == "pending" && inv.invite_expires_at <= Utc::now() { "expired".into() } else { inv.status.clone() }
}

fn to_dto(inv: invitations::Model, inviter: Option<PersonRef>) -> InvitationDto {
    InvitationDto {
        status: status_of(&inv),
        id: inv.id,
        account_id: inv.account_id,
        email: inv.email,
        role: inv.role,
        permission_overrides: inv.permission_overrides,
        share_bp: inv.share_bp,
        access_expires_at: inv.access_expires_at,
        invite_expires_at: inv.invite_expires_at,
        invited_by: inviter,
        created_at: inv.created_at,
    }
}

/// How the invitation email names the offered role.
fn role_label(role: &str) -> &'static str {
    match role {
        "co_owner" => "cointestatario",
        "guardian" => "tutore",
        _ => "ospite in sola lettura",
    }
}

/// Conflict message for an invitation that can no longer be used.
fn closed_invitation_message(status: &str) -> String {
    let state = match status {
        "accepted" => "è già stato accettato",
        "declined" => "è stato rifiutato",
        "revoked" => "è stato revocato",
        "expired" => "è scaduto",
        _ => "non è più valido",
    };
    format!("Questo invito {state}")
}

/// Roles that may be offered on an account of `kind`.
fn invitable_roles(kind: &str) -> &'static [&'static str] {
    match kind {
        "child" => &["guardian", "viewer"],
        "joint" => &["co_owner", "viewer"],
        _ => &["viewer"],
    }
}

/// Resolve the access expiry from the explicit date or the preset.
fn access_expiry(req: &NewInvitation) -> ApiResult<Option<DateTime<FixedOffset>>> {
    if let Some(at) = req.access_expires_at {
        validate_future("accessExpiresAt", Some(at))?;
        return Ok(Some(at));
    }
    let now = Utc::now();
    match req.access_expiry.as_deref() {
        None | Some("never") => Ok(None),
        Some("30d") => Ok(Some((now + Duration::days(30)).into())),
        Some("fiscal") => {
            let end = Utc
                .with_ymd_and_hms(now.year(), 12, 31, 23, 59, 59)
                .single()
                .ok_or_else(|| anyhow::anyhow!("invalid end of year"))?;
            Ok(Some(end.into()))
        }
        Some(_) => Err(invalid("accessExpiry", "one_of", "Scadenza non valida: scegli mai, 30 giorni o fine anno")),
    }
}

// ---------- account-scoped ----------

/// The account's pending, unexpired invitations, newest first.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/invitations",
    operation_id = "listInvitations",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Inviti in attesa", body = Vec<InvitationDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.view` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<InvitationDto>>> {
    let db = &state.db;
    let ctx = authz::account(db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let rows: Vec<_> = invitations::Entity::find()
        .filter(invitations::Column::AccountId.eq(account_id))
        .filter(invitations::Column::Status.eq("pending"))
        .filter(invitations::Column::InviteExpiresAt.gt(Utc::now()))
        .order_by_desc(invitations::Column::CreatedAt)
        .all(db)
        .await?;
    let people = persons_by_id(db, rows.iter().filter_map(|i| i.invited_by)).await?;
    Ok(Json(
        rows.into_iter()
            .map(|i| {
                let inviter = i.invited_by.and_then(|id| people.get(&id)).map(PersonRef::from);
                to_dto(i, inviter)
            })
            .collect(),
    ))
}

/// Invite someone by email to a role on the account; the link is emailed and the token returned once.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/invitations",
    operation_id = "createInvitation",
    tag = "households",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = NewInvitation,
    responses(
        (status = 201, description = "Invito creato e inviato via email", body = CreatedInvitation),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `members.manage` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso, invito già in attesa, persona già membro, o quota con più titolari", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi (email, ruolo, permessi, quota, scadenza)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<NewInvitation>,
) -> ApiResult<(StatusCode, Json<CreatedInvitation>)> {
    req.validate()?;
    let overrides = req.permission_overrides.clone().unwrap_or_else(|| serde_json::json!({}));
    validate_overrides(&overrides)?;
    let access_expires_at = access_expiry(&req)?;
    let email = req.email.trim().to_lowercase();

    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    ctx.require(Permission::MembersManage)?;
    ctx.require_writable()?;
    if !invitable_roles(&ctx.account.kind).contains(&req.role.as_str()) {
        return Err(invalid("role", "not_assignable", ROLE_NOT_ALLOWED));
    }
    if !matches!(ctx.role, Role::Owner | Role::CoOwner) && req.role != "viewer" {
        return Err(ApiError::forbidden(Permission::MembersManage.key()));
    }
    if req.share_bp.is_some_and(|bp| bp > 0) {
        if req.role != "co_owner" {
            return Err(invalid("shareBp", "not_allowed", "Solo un cointestatario può ricevere una quota"));
        }
        // Offering a share changes the current owners' shares: only a sole holder can decide it alone.
        if holders(&txn, account_id).await?.len() > 1 {
            return Err(ApiError::Conflict("Con più titolari le quote si cambiano dopo l'invito".into()));
        }
    }

    let pending = invitations::Entity::find()
        .filter(invitations::Column::AccountId.eq(account_id))
        .filter(invitations::Column::Email.eq(email.clone()))
        .filter(invitations::Column::Status.eq("pending"))
        .filter(invitations::Column::InviteExpiresAt.gt(Utc::now()))
        .one(&txn)
        .await?;
    if pending.is_some() {
        return Err(ApiError::Conflict("C'è già un invito in attesa per questa email".into()));
    }
    let invitee = find_user_by_email(&txn, &email).await?;
    if let Some(u) = &invitee
        && already_member(&txn, &ctx, u.id).await?
    {
        return Err(ApiError::Conflict("Questa persona ha già accesso al conto".into()));
    }

    let token = tokens::random_token();
    let now = Utc::now();
    let days = req.invite_expires_in_days.unwrap_or(DEFAULT_INVITE_DAYS);
    let invitation = invitations::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(ctx.household_id()),
        account_id: Set(account_id),
        email: Set(email),
        role: Set(req.role.clone()),
        permission_overrides: Set(overrides),
        share_bp: Set(req.share_bp.filter(|bp| *bp > 0)),
        access_expires_at: Set(access_expires_at),
        invite_expires_at: Set((now + Duration::days(days)).into()),
        token_hash: Set(tokens::hash_token(&token)),
        status: Set("pending".into()),
        invited_by: Set(Some(ctx.person_id())),
        accepted_by_user: Set(None),
        created_at: Set(now.into()),
    }
    .insert(&txn)
    .await?;
    Event::on(&ctx, "invitation.created", Some(invitation.id))
        .after(
            serde_json::json!({ "email": invitation.email, "role": invitation.role, "shareBp": invitation.share_bp }),
        )
        .record(&txn)
        .await?;

    let link = format!("/invitations/{token}");
    // Everyone gets the link by email (an invitee without an account signs up from it)...
    let household = household_name(&txn, ctx.household_id()).await?;
    let (subject, body) = mail::templates::invitation(
        &state.config.public_app_url,
        &token,
        &ctx.person.display_name,
        &ctx.account.name,
        &household,
        role_label(&invitation.role),
        days,
    );
    mail::enqueue(&txn, &invitation.email, &subject, &body, "invitation").await?;
    // ...and someone who already uses the app also gets an in-app notification.
    if let Some(u) = invitee
        && let Some(person) = user_persons(&txn, u.id).await?.into_iter().next()
    {
        let title = format!("{} ti ha invitato", ctx.person.display_name);
        let body = format!("Accesso al conto {}", ctx.account.name);
        notify(&txn, person.id, &title, &body, Some(&link)).await?;
    }
    txn.commit().await?;
    mail::spawn_delivery(&state);
    let dto = to_dto(invitation, Some(PersonRef::from(&ctx.person)));
    Ok((StatusCode::CREATED, Json(CreatedInvitation { invitation: dto, token, link })))
}

async fn find_user_by_email(db: &impl ConnectionTrait, email: &str) -> ApiResult<Option<users::Model>> {
    Ok(users::Entity::find()
        .filter(Expr::cust_with_values("lower(email) = $1", [email.to_lowercase()]))
        .one(db)
        .await?)
}

async fn already_member(db: &impl ConnectionTrait, ctx: &AccountCtx, user_id: Uuid) -> ApiResult<bool> {
    let Some(person) = persons::Entity::find()
        .filter(persons::Column::HouseholdId.eq(ctx.household_id()))
        .filter(persons::Column::UserId.eq(user_id))
        .one(db)
        .await?
    else {
        return Ok(false);
    };
    Ok(account_grants::Entity::find()
        .filter(account_grants::Column::AccountId.eq(ctx.account_id()))
        .filter(account_grants::Column::PersonId.eq(person.id))
        .filter(account_grants::Column::Status.eq("active"))
        .one(db)
        .await?
        .is_some())
}

/// Withdraw a pending invitation; its link stops working.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/invitations/{invitation_id}",
    operation_id = "revokeInvitation",
    tag = "households",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("invitation_id" = Uuid, Path, description = "Invito"),
    ),
    responses(
        (status = 204, description = "Invito revocato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `members.manage` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o invito non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Invito non più in attesa", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn revoke(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, invitation_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let txn = state.db.begin().await?;
    let ctx = authz::account(&txn, &user, account_id).await?;
    ctx.require(Permission::MembersManage)?;
    let invitation = invitations::Entity::find_by_id(invitation_id)
        .one(&txn)
        .await?
        .filter(|i| i.account_id == account_id)
        .ok_or(ApiError::NotFound("invitation"))?;
    if !matches!(ctx.role, Role::Owner | Role::CoOwner) && invitation.role != "viewer" {
        return Err(ApiError::forbidden(Permission::MembersManage.key()));
    }
    if invitation.status != "pending" {
        return Err(ApiError::Conflict(closed_invitation_message(&invitation.status)));
    }
    let mut active = invitation.into_active_model();
    active.status = Set("revoked".into());
    active.update(&txn).await?;
    Event::on(&ctx, "invitation.revoked", Some(invitation_id)).record(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- by token ----------

async fn by_token(db: &impl ConnectionTrait, token: &str) -> ApiResult<invitations::Model> {
    invitations::Entity::find()
        .filter(invitations::Column::TokenHash.eq(tokens::hash_token(token)))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("invitation"))
}

/// Public: enough to decide whether to accept, nothing more.
#[utoipa::path(
    get,
    path = "/invitations/{token}",
    operation_id = "previewInvitation",
    tag = "households",
    params(("token" = String, Path, description = "Token del link d'invito")),
    responses(
        (status = 200, description = "Anteprima dell'invito", body = InvitationPreview),
        (status = 404, description = "Invito non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn preview(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> ApiResult<Json<InvitationPreview>> {
    let db = &state.db;
    let inv = by_token(db, &token).await?;
    let account =
        accounts::Entity::find_by_id(inv.account_id).one(db).await?.ok_or(ApiError::NotFound("invitation"))?;
    let household =
        households::Entity::find_by_id(inv.household_id).one(db).await?.ok_or(ApiError::NotFound("invitation"))?;
    let inviter = match inv.invited_by {
        Some(id) => persons::Entity::find_by_id(id).one(db).await?.as_ref().map(PersonRef::from),
        None => None,
    };
    Ok(Json(InvitationPreview {
        status: status_of(&inv),
        household_name: household.name,
        account_name: account.name,
        account_kind: account.kind,
        role: inv.role,
        inviter,
        email: inv.email,
        invite_expires_at: inv.invite_expires_at,
    }))
}

/// Load a pending, unexpired invitation addressed to the caller.
async fn for_caller(
    db: &impl ConnectionTrait,
    user: &AuthUser,
    token: &str,
) -> ApiResult<(invitations::Model, users::Model)> {
    let inv = by_token(db, token).await?;
    let account = users::Entity::find_by_id(user.user_id).one(db).await?.ok_or(ApiError::Unauthorized)?;
    if account.email.to_lowercase() != inv.email.to_lowercase() {
        return Err(ApiError::forbidden("invitation_email_mismatch"));
    }
    match status_of(&inv).as_str() {
        "pending" => Ok((inv, account)),
        other => Err(ApiError::Conflict(closed_invitation_message(other))),
    }
}

/// Accept an invitation addressed to the caller's email: grants the role (and any offered share).
#[utoipa::path(
    post,
    path = "/invitations/{token}/accept",
    operation_id = "acceptInvitation",
    tag = "households",
    security(("bearer" = [])),
    params(("token" = String, Path, description = "Token del link d'invito")),
    responses(
        (status = 200, description = "Invito accettato: il conto è ora visibile", body = AccountDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`invitation_email_mismatch`: l'invito è per un'altra email", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Invito non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Invito non più valido, conto non attivo, o accesso già presente", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn accept(
    State(state): State<AppState>,
    user: AuthUser,
    Path(token): Path<String>,
) -> ApiResult<Json<AccountDto>> {
    let txn = state.db.begin().await?;
    let (inv, account_user) = for_caller(&txn, &user, &token).await?;
    let account =
        accounts::Entity::find_by_id(inv.account_id).one(&txn).await?.ok_or(ApiError::NotFound("invitation"))?;
    if !matches!(account.status.as_str(), "active" | "closing") {
        return Err(ApiError::Conflict(account_status_message(&account.status)));
    }

    // The caller's person in the inviting household, created on first join.
    let existing = persons::Entity::find()
        .filter(persons::Column::HouseholdId.eq(inv.household_id))
        .filter(persons::Column::UserId.eq(user.user_id))
        .one(&txn)
        .await?;
    let person = match existing {
        Some(p) => p,
        None => {
            let elsewhere = user_persons(&txn, user.user_id).await?.into_iter().next();
            let display_name = elsewhere
                .as_ref()
                .map(|p| p.display_name.clone())
                .unwrap_or_else(|| account_user.email.split('@').next().unwrap_or("Invitato").to_owned());
            persons::ActiveModel {
                id: Set(Uuid::now_v7()),
                household_id: Set(inv.household_id),
                user_id: Set(Some(user.user_id)),
                initials: Set(setup::initials(&display_name)),
                display_name: Set(display_name),
                color: Set(elsewhere.map_or_else(|| "tertiary".into(), |p| p.color)),
                kind: Set("adult".into()),
                // Read-only guests (an accountant) stay outside the family view.
                household_role: Set(if inv.role == "viewer" { "external" } else { "member" }.into()),
                birth_date: Set(None),
                created_at: Set(Utc::now().into()),
            }
            .insert(&txn)
            .await?
        }
    };
    let already = account_grants::Entity::find()
        .filter(account_grants::Column::AccountId.eq(inv.account_id))
        .filter(account_grants::Column::PersonId.eq(person.id))
        .filter(account_grants::Column::Status.eq("active"))
        .one(&txn)
        .await?;
    if already.is_some() {
        return Err(ApiError::Conflict("Hai già accesso a questo conto".into()));
    }

    let grant = account_grants::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(inv.account_id),
        person_id: Set(person.id),
        role: Set(inv.role.clone()),
        permission_overrides: Set(inv.permission_overrides.clone()),
        approval_threshold: Set(None),
        expires_at: Set(inv.access_expires_at),
        status: Set("active".into()),
        granted_by: Set(inv.invited_by),
        created_at: Set(Utc::now().into()),
        revoked_at: Set(None),
    }
    .insert(&txn)
    .await?;
    sync_guardianship(&txn, inv.account_id, person.id, false, inv.role == "guardian").await?;

    let ctx = authz::account(&txn, &user, inv.account_id).await?;
    if let Some(bp) = inv.share_bp.filter(|bp| *bp > 0) {
        let existing: Vec<(Uuid, i32)> =
            current_shares(&txn, inv.account_id).await?.into_iter().map(|s| (s.person_id, s.share_bp)).collect();
        let shares: Vec<ShareInput> = rescale(&existing, person.id, bp)
            .into_iter()
            .map(|(person_id, share_bp)| ShareInput { person_id, share_bp })
            .collect();
        apply_shares(&txn, &ctx, &shares).await?;
    }

    let (id, invited_by) = (inv.id, inv.invited_by);
    let mut active = inv.into_active_model();
    active.status = Set("accepted".into());
    active.accepted_by_user = Set(Some(user.user_id));
    active.update(&txn).await?;
    Event::on(&ctx, "invitation.accepted", Some(id))
        .after(serde_json::json!({ "grantId": grant.id, "role": grant.role }))
        .record(&txn)
        .await?;
    if let Some(inviter) = invited_by {
        let title = format!("{} ha accettato l'invito", person.display_name);
        notify(&txn, inviter, &title, &account.name, Some(&format!("/accounts/{}/members", account.id))).await?;
    }
    let name = household_name(&txn, account.household_id).await?;
    let dto = account_dto(&txn, account, &grant, name).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Decline an invitation addressed to the caller's email; the inviter is notified.
#[utoipa::path(
    post,
    path = "/invitations/{token}/decline",
    operation_id = "declineInvitation",
    tag = "households",
    security(("bearer" = [])),
    params(("token" = String, Path, description = "Token del link d'invito")),
    responses(
        (status = 204, description = "Invito rifiutato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`invitation_email_mismatch`: l'invito è per un'altra email", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Invito non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Invito non più valido", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn decline(
    State(state): State<AppState>,
    user: AuthUser,
    Path(token): Path<String>,
) -> ApiResult<StatusCode> {
    let txn = state.db.begin().await?;
    let (inv, account_user) = for_caller(&txn, &user, &token).await?;
    let (id, invited_by, account_id, household_id) = (inv.id, inv.invited_by, inv.account_id, inv.household_id);
    let mut active = inv.into_active_model();
    active.status = Set("declined".into());
    active.accepted_by_user = Set(Some(user.user_id));
    active.update(&txn).await?;
    // The invitee may have no person in this household: the event is recorded as a system one.
    Event {
        household_id,
        account_id: Some(account_id),
        actor: Actor::System,
        action: "invitation.declined",
        subject_id: Some(id),
        before: None,
        after: None,
    }
    .record(&txn)
    .await?;
    if let Some(inviter) = invited_by {
        let body = format!("{} non ha accettato l'invito", account_user.email);
        notify(&txn, inviter, "Invito rifiutato", &body, Some(&format!("/accounts/{account_id}/members"))).await?;
    }
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
