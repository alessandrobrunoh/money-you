//! Links sent by email: address verification (48 h) and password reset (1 h). Tokens are single-use and stored
//! only as `tokens::hash_token` in `auth_tokens`.

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{auth_tokens, users};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait, sea_query::Expr,
};
use serde::Deserialize;
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{
    find_user_by_email, hash_blocking, revoke_all_except, security_event,
    throttle::{self, AuthError, AuthResult, ClientIp},
};
use crate::{
    auth::{AuthUser, tokens},
    error::{ApiError, ApiResult},
    mail,
    state::AppState,
};

const VERIFY_EMAIL: &str = "verify_email";
const RESET_PASSWORD: &str = "reset_password";
const VERIFY_TTL: chrono::Duration = chrono::Duration::hours(48);
const RESET_TTL: chrono::Duration = chrono::Duration::hours(1);
/// At most one email of each kind per user in this interval.
const RESEND_INTERVAL: chrono::Duration = chrono::Duration::minutes(1);

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[schema(as = EmailTokenRequest)]
pub struct TokenRequest {
    /// The token from the emailed link.
    #[validate(length(min = 1, max = 256, message = "Il link non è valido o è scaduto"))]
    pub token: String,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
pub struct ForgotPasswordRequest {
    #[validate(email(message = "Indirizzo email non valido"))]
    #[schema(format = "email", example = "mario.rossi@example.com")]
    pub email: String,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ResetPasswordRequest {
    /// The token from the emailed link (valid 1 hour, single use).
    #[validate(length(min = 1, max = 256, message = "Il link non è valido o è scaduto"))]
    pub token: String,
    /// 10 to 256 characters.
    #[validate(length(min = 10, max = 256, message = "La password deve avere da 10 a 256 caratteri"))]
    #[schema(format = Password, min_length = 10, max_length = 256)]
    pub new_password: String,
}

/// Create a verification token and queue its email (inside the caller's transaction). The caller runs
/// [`mail::spawn_delivery`] after committing.
pub(super) async fn queue_verification(
    state: &AppState,
    db: &impl ConnectionTrait,
    user: &users::Model,
) -> ApiResult<()> {
    let token = issue_token(db, user.id, VERIFY_EMAIL, VERIFY_TTL).await?;
    let (subject, body) = mail::templates::verify_email(&state.config.public_app_url, &token);
    mail::enqueue(db, &user.email, &subject, &body, VERIFY_EMAIL).await?;
    Ok(())
}

/// `POST /auth/verify-email {token}` (public): mark the address verified.
#[utoipa::path(
    post,
    path = "/auth/verify-email",
    tag = "auth",
    request_body = TokenRequest,
    responses(
        (status = 204, description = "Email verificata"),
        (status = 400, description = "Link non valido, già usato o scaduto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn verify_email(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<TokenRequest>,
) -> ApiResult<StatusCode> {
    req.validate()?;
    let txn = state.db.begin().await?;
    let token = consume_token(&txn, &req.token, VERIFY_EMAIL).await?;
    users::Entity::update_many()
        .col_expr(users::Column::EmailVerifiedAt, Expr::value(now()))
        .col_expr(users::Column::UpdatedAt, Expr::value(now()))
        .filter(users::Column::Id.eq(token.user_id))
        .filter(users::Column::EmailVerifiedAt.is_null())
        .exec(&txn)
        .await?;
    security_event(&txn, Some(token.user_id), "email_verified", &headers).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /auth/verify-email/resend`: send a new verification link (earlier ones stop working). One per minute;
/// 409 when the address is already verified.
#[utoipa::path(
    post,
    path = "/auth/verify-email/resend",
    tag = "auth",
    security(("bearer" = [])),
    responses(
        (status = 202, description = "Nuovo link in invio"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Email già verificata", body = crate::openapi::ErrorResponse),
        (status = 429, description = "Un invio al minuto (`Retry-After`)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn resend_verification(
    State(state): State<AppState>,
    ip: ClientIp,
    user: AuthUser,
) -> AuthResult<StatusCode> {
    throttle::limit_ip("verify-resend", &ip)?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if account.email_verified_at.is_some() {
        return Err(ApiError::Conflict("L'email è già verificata".into()).into());
    }
    if let Some(retry_after) = recently_sent(&state.db, account.id, VERIFY_EMAIL).await? {
        return Err(AuthError::TooManyRequests { retry_after });
    }
    let txn = state.db.begin().await?;
    invalidate_tokens(&txn, account.id, VERIFY_EMAIL).await?;
    queue_verification(&state, &txn, &account).await?;
    txn.commit().await?;
    mail::spawn_delivery(&state);
    Ok(StatusCode::ACCEPTED)
}

/// `POST /auth/password/forgot {email}` (public): email a reset link. Always 202, whether or not the address is
/// registered; a user gets at most one link per minute (earlier links stop working).
#[utoipa::path(
    post,
    path = "/auth/password/forgot",
    tag = "auth",
    request_body = ForgotPasswordRequest,
    responses(
        (status = 202, description = "Sempre, che l'email sia registrata o no"),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
        (status = 429, description = "Troppe richieste da questo indirizzo IP (`Retry-After`)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn forgot_password(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    Json(req): Json<ForgotPasswordRequest>,
) -> AuthResult<StatusCode> {
    req.validate()?;
    throttle::limit_ip("forgot-password", &ip)?;
    let Some(user) = find_user_by_email(&state.db, req.email.trim()).await? else {
        return Ok(StatusCode::ACCEPTED);
    };
    if recently_sent(&state.db, user.id, RESET_PASSWORD).await?.is_some() {
        return Ok(StatusCode::ACCEPTED);
    }
    let txn = state.db.begin().await?;
    invalidate_tokens(&txn, user.id, RESET_PASSWORD).await?;
    let token = issue_token(&txn, user.id, RESET_PASSWORD, RESET_TTL).await?;
    let (subject, body) = mail::templates::reset_password(&state.config.public_app_url, &token);
    mail::enqueue(&txn, &user.email, &subject, &body, RESET_PASSWORD).await?;
    security_event(&txn, Some(user.id), "password_reset_requested", &headers).await?;
    txn.commit().await?;
    mail::spawn_delivery(&state);
    Ok(StatusCode::ACCEPTED)
}

/// `POST /auth/password/reset {token, newPassword}` (public): set a new password, sign out every device, clear
/// any lockout. Opening the link also proves the address, so it counts as verified.
#[utoipa::path(
    post,
    path = "/auth/password/reset",
    tag = "auth",
    request_body = ResetPasswordRequest,
    responses(
        (status = 204, description = "Password impostata, tutti i dispositivi disconnessi"),
        (status = 400, description = "Link non valido, già usato o scaduto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn reset_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ResetPasswordRequest>,
) -> ApiResult<StatusCode> {
    req.validate()?;
    let new_hash = hash_blocking(req.new_password).await?;
    let txn = state.db.begin().await?;
    let token = consume_token(&txn, &req.token, RESET_PASSWORD).await?;
    let user = users::Entity::find_by_id(token.user_id).one(&txn).await?.ok_or(ApiError::NotFound("user"))?;
    let email = user.email.clone();
    let verified_at = user.email_verified_at.unwrap_or_else(now);
    let mut active = user.into_active_model();
    active.password_hash = Set(new_hash);
    active.failed_login_count = Set(0);
    active.locked_until = Set(None);
    active.email_verified_at = Set(Some(verified_at));
    active.updated_at = Set(now());
    active.update(&txn).await?;
    revoke_all_except(&txn, token.user_id, None).await?;
    invalidate_tokens(&txn, token.user_id, RESET_PASSWORD).await?;
    security_event(&txn, Some(token.user_id), "password_reset", &headers).await?;
    let (subject, body) = mail::templates::password_reset_done(&state.config.public_app_url);
    mail::enqueue(&txn, &email, &subject, &body, "password_reset_done").await?;
    txn.commit().await?;
    mail::spawn_delivery(&state);
    Ok(StatusCode::NO_CONTENT)
}

// ---------- helpers ----------

fn now() -> DateTime<FixedOffset> {
    Utc::now().into()
}

/// Store a new token's hash; returns the token to put in the link.
async fn issue_token(
    db: &impl ConnectionTrait,
    user_id: Uuid,
    purpose: &str,
    ttl: chrono::Duration,
) -> ApiResult<String> {
    let token = tokens::random_token();
    let now = Utc::now();
    auth_tokens::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(user_id),
        purpose: Set(purpose.into()),
        token_hash: Set(tokens::hash_token(&token)),
        expires_at: Set((now + ttl).into()),
        used_at: Set(None),
        created_at: Set(now.into()),
    }
    .insert(db)
    .await?;
    Ok(token)
}

/// Mark a valid token used and return it; 400 when it is unknown, used, expired or for another purpose.
async fn consume_token(db: &impl ConnectionTrait, token: &str, purpose: &str) -> ApiResult<auth_tokens::Model> {
    let invalid = || ApiError::BadRequest("Il link non è valido o è scaduto".into());
    let row = auth_tokens::Entity::find()
        .filter(auth_tokens::Column::TokenHash.eq(tokens::hash_token(token)))
        .filter(auth_tokens::Column::Purpose.eq(purpose))
        .one(db)
        .await?
        .ok_or_else(invalid)?;
    if row.used_at.is_some() || row.expires_at < Utc::now() {
        return Err(invalid());
    }
    // Conditional update: two concurrent uses cannot both succeed.
    let result = auth_tokens::Entity::update_many()
        .col_expr(auth_tokens::Column::UsedAt, Expr::value(now()))
        .filter(auth_tokens::Column::Id.eq(row.id))
        .filter(auth_tokens::Column::UsedAt.is_null())
        .exec(db)
        .await?;
    if result.rows_affected != 1 {
        return Err(invalid());
    }
    Ok(row)
}

/// Retire the user's unused tokens of this purpose.
async fn invalidate_tokens(db: &impl ConnectionTrait, user_id: Uuid, purpose: &str) -> ApiResult<()> {
    auth_tokens::Entity::update_many()
        .col_expr(auth_tokens::Column::UsedAt, Expr::value(now()))
        .filter(auth_tokens::Column::UserId.eq(user_id))
        .filter(auth_tokens::Column::Purpose.eq(purpose))
        .filter(auth_tokens::Column::UsedAt.is_null())
        .exec(db)
        .await?;
    Ok(())
}

/// `Some(seconds to wait)` when a token of this purpose was issued less than [`RESEND_INTERVAL`] ago.
async fn recently_sent(db: &impl ConnectionTrait, user_id: Uuid, purpose: &str) -> ApiResult<Option<u64>> {
    let latest = auth_tokens::Entity::find()
        .filter(auth_tokens::Column::UserId.eq(user_id))
        .filter(auth_tokens::Column::Purpose.eq(purpose))
        .order_by_desc(auth_tokens::Column::CreatedAt)
        .one(db)
        .await?;
    Ok(latest.and_then(|t| {
        let elapsed = Utc::now().signed_duration_since(t.created_at);
        (elapsed < RESEND_INTERVAL).then(|| (RESEND_INTERVAL - elapsed).num_seconds().max(1) as u64)
    }))
}
