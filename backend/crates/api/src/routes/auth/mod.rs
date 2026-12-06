//! `/auth/**`: registration, login (with optional two-step verification), token refresh, logout, current user,
//! device sessions, strong auth, password change and reset, email verification, TOTP and recovery codes, and the
//! security log.
//!
//! | Endpoint | Caller | Notes |
//! |---|---|---|
//! | `POST /auth/register` | public | 201 tokens; queues the verification email |
//! | `POST /auth/login` | public | 200 tokens, or 200 `{ mfaRequired, mfaToken, expiresIn, methods }` with 2FA on |
//! | `POST /auth/login/mfa` | MFA token | `{ mfaToken, code \| recoveryCode }` → 200 tokens |
//! | `POST /auth/refresh` | refresh token | rotates; replaying a previous token revokes the session |
//! | `POST /auth/logout` | user | revokes this session |
//! | `GET /auth/me` | user | user (`emailVerified`, `totpEnabled`, `recoveryCodesRemaining`), person, household, accounts |
//! | `GET /auth/sessions` · `DELETE /auth/sessions/{id}` · `POST /auth/sessions/revoke-others` | user | devices (1.9) |
//! | `GET /auth/security-events?limit=` | user | own security log, newest first (default 50, max 200) |
//! | `POST /auth/strong-auth` | user | `{ password }` or `{ code }` (TOTP) → 204; valid 5 minutes |
//! | `POST /auth/password` | user | change password, signs out the other devices |
//! | `POST /auth/password/forgot` | public | `{ email }` → always 202 |
//! | `POST /auth/password/reset` | public | `{ token, newPassword }` → 204; signs out every device, clears lockout |
//! | `POST /auth/verify-email` | public | `{ token }` → 204 |
//! | `POST /auth/verify-email/resend` | user | 202; one per minute |
//! | `POST /auth/totp/setup` | user + strong auth | `{ secret, otpauthUri, digits, period }` |
//! | `POST /auth/totp/confirm` | user | `{ code }` → `{ recoveryCodes }` (shown once) |
//! | `POST /auth/totp/disable` | user + strong auth | `{ code }` or `{ password }` → 204 |
//! | `POST /auth/recovery-codes/regenerate` | user + strong auth | `{ recoveryCodes }` |
//!
//! **Login response shapes.** Without two-step verification `POST /auth/login` answers exactly as before:
//! `{ accessToken, refreshToken, tokenType, expiresIn, sessionId }`. With it, a correct password answers
//! `{ mfaRequired: true, mfaToken, expiresIn: 300, methods: ["totp", "recovery_code"] }`; the client then calls
//! `POST /auth/login/mfa` with the `mfaToken` and either `code` (6 digits) or `recoveryCode`, and receives the usual
//! token response. Clients tell the two apart by `mfaRequired`.
//!
//! **Throttling** (see [`throttle`]): wrong passwords and second-factor codes lock the account after 5 failures
//! (15 min, doubling up to 24 h); login, forgot-password and verify-resend are limited per IP. Throttled requests
//! get **429** `too_many_requests` with `details.retryAfter` and a `Retry-After` header.

mod account;
mod email;
mod session;
mod throttle;
mod two_factor;

use axum::{
    Router,
    http::{HeaderMap, header},
    routing::{delete, get, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{security_events, sessions, users};
use sea_orm::{ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, Set, sea_query::Expr};
use serde::{Deserialize, Serialize};
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;
use validator::Validate;

use crate::{
    auth::{password, tokens},
    error::ApiResult,
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/register", post(session::register))
        .route("/auth/login", post(session::login))
        .route("/auth/login/mfa", post(session::login_mfa))
        .route("/auth/refresh", post(session::refresh))
        .route("/auth/logout", post(session::logout))
        .route("/auth/strong-auth", post(session::strong_auth))
        .route("/auth/password", post(session::change_password))
        .route("/auth/password/forgot", post(email::forgot_password))
        .route("/auth/password/reset", post(email::reset_password))
        .route("/auth/verify-email", post(email::verify_email))
        .route("/auth/verify-email/resend", post(email::resend_verification))
        .route("/auth/me", get(account::me))
        .route("/auth/sessions", get(account::list_sessions))
        .route("/auth/sessions/{id}", delete(account::revoke_session))
        .route("/auth/sessions/revoke-others", post(account::revoke_other_sessions))
        .route("/auth/security-events", get(account::list_security_events))
        .route("/auth/totp/setup", post(two_factor::setup))
        .route("/auth/totp/confirm", post(two_factor::confirm))
        .route("/auth/totp/disable", post(two_factor::disable))
        .route("/auth/recovery-codes/regenerate", post(two_factor::regenerate_recovery_codes))
}

// ---------- shared DTOs ----------

/// The device opening the session, shown in the device list.
#[derive(Debug, Default, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    /// Defaults to the `User-Agent`.
    #[validate(length(max = 120, message = "Il nome del dispositivo può avere al massimo 120 caratteri"))]
    #[schema(example = "iPhone di Mario", max_length = 120)]
    pub device_name: Option<String>,
    /// `web`, `ios`, `android`, `desktop`; defaults to `web`.
    #[validate(length(max = 20, message = "Piattaforma non valida"))]
    #[schema(example = "ios", max_length = 20)]
    pub platform: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TokenResponse {
    /// JWT for `Authorization: Bearer`.
    pub access_token: String,
    /// Opaque; exchange it at `POST /auth/refresh` (single use, rotates).
    pub refresh_token: String,
    /// Always `Bearer`.
    #[schema(value_type = String, example = "Bearer")]
    pub token_type: &'static str,
    /// Access-token lifetime in seconds.
    #[schema(example = 900)]
    pub expires_in: i64,
    pub session_id: Uuid,
}

// ---------- shared helpers ----------

/// Hash of a throwaway password; only used to equalise login timing for unknown emails.
static DUMMY_HASH: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| password::hash(&tokens::random_token()).expect("hashing dummy password"));

async fn find_user_by_email(db: &impl ConnectionTrait, email: &str) -> ApiResult<Option<users::Model>> {
    Ok(users::Entity::find()
        .filter(Expr::cust_with_values("lower(email) = $1", [email.to_lowercase()]))
        .one(db)
        .await?)
}

async fn hash_blocking(password: String) -> ApiResult<String> {
    Ok(tokio::task::spawn_blocking(move || password::hash(&password)).await.map_err(anyhow::Error::from)??)
}

async fn verify_blocking(password: String, phc: String) -> ApiResult<bool> {
    Ok(tokio::task::spawn_blocking(move || password::verify(&password, &phc)).await.map_err(anyhow::Error::from)?)
}

/// Open a device session and issue its tokens. `mfa_verified` records that the second factor was checked.
async fn open_session(
    state: &AppState,
    db: &impl ConnectionTrait,
    user_id: Uuid,
    device: &DeviceInfo,
    headers: &HeaderMap,
    mfa_verified: bool,
) -> ApiResult<TokenResponse> {
    let now = Utc::now();
    let refresh_token = tokens::random_token();
    let device_name = device
        .device_name
        .clone()
        .or_else(|| {
            headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).map(|ua| ua.chars().take(120).collect())
        })
        .unwrap_or_else(|| "Dispositivo sconosciuto".into());
    let session = sessions::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(user_id),
        device_name: Set(device_name),
        platform: Set(device.platform.clone().unwrap_or_else(|| "web".into())),
        location: Set(None),
        refresh_token_hash: Set(tokens::hash_token(&refresh_token)),
        previous_refresh_token_hash: Set(None),
        mfa_verified: Set(mfa_verified),
        // Signing in counts as a strong authentication.
        strong_auth_at: Set(Some(now.into())),
        created_at: Set(now.into()),
        last_seen_at: Set(now.into()),
        expires_at: Set((now + state.config.refresh_token_ttl).into()),
        revoked_at: Set(None),
    }
    .insert(db)
    .await?;
    let (access_token, expires_in) = state.tokens.issue_access(user_id, session.id)?;
    Ok(TokenResponse { access_token, refresh_token, token_type: "Bearer", expires_in, session_id: session.id })
}

/// Revoke one of the user's sessions; `false` when it does not exist or is already revoked.
async fn revoke(db: &impl ConnectionTrait, user_id: Uuid, session_id: Uuid) -> ApiResult<bool> {
    let result = sessions::Entity::update_many()
        .col_expr(sessions::Column::RevokedAt, Expr::value(DateTime::<FixedOffset>::from(Utc::now())))
        .filter(sessions::Column::Id.eq(session_id))
        .filter(sessions::Column::UserId.eq(user_id))
        .filter(sessions::Column::RevokedAt.is_null())
        .exec(db)
        .await?;
    Ok(result.rows_affected > 0)
}

async fn revoke_all_except(db: &impl ConnectionTrait, user_id: Uuid, keep: Option<Uuid>) -> ApiResult<()> {
    let mut query = sessions::Entity::update_many()
        .col_expr(sessions::Column::RevokedAt, Expr::value(DateTime::<FixedOffset>::from(Utc::now())))
        .filter(sessions::Column::UserId.eq(user_id))
        .filter(sessions::Column::RevokedAt.is_null());
    if let Some(keep) = keep {
        query = query.filter(sessions::Column::Id.ne(keep));
    }
    query.exec(db).await?;
    Ok(())
}

async fn security_event(
    db: &impl ConnectionTrait,
    user_id: Option<Uuid>,
    kind: &str,
    headers: &HeaderMap,
) -> ApiResult<()> {
    security_event_with(db, user_id, kind, headers, serde_json::json!({})).await
}

async fn security_event_with(
    db: &impl ConnectionTrait,
    user_id: Option<Uuid>,
    kind: &str,
    headers: &HeaderMap,
    detail: serde_json::Value,
) -> ApiResult<()> {
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(|s| s.chars().take(200).collect());
    security_events::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(user_id),
        kind: Set(kind.into()),
        ip: Set(header("x-forwarded-for")),
        user_agent: Set(header("user-agent")),
        detail: Set(detail),
        created_at: Set(Utc::now().into()),
    }
    .insert(db)
    .await?;
    Ok(())
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(
            session::register,
            session::login,
            session::login_mfa,
            session::refresh,
            session::logout,
            session::strong_auth,
            session::change_password,
            email::forgot_password,
            email::reset_password,
            email::verify_email,
            email::resend_verification,
            account::me,
            account::list_sessions,
            account::revoke_session,
            account::revoke_other_sessions,
            account::list_security_events,
            two_factor::setup,
            two_factor::confirm,
            two_factor::disable,
            two_factor::regenerate_recovery_codes,
        ),
        components(schemas(
            DeviceInfo,
            TokenResponse,
            session::RegisterRequest,
            session::LoginRequest,
            session::MfaLoginRequest,
            session::LoginResponse,
            session::MfaChallenge,
            session::RefreshRequest,
            session::StrongAuthRequest,
            session::ChangePasswordRequest,
            email::TokenRequest,
            email::ForgotPasswordRequest,
            email::ResetPasswordRequest,
            account::MeResponse,
            account::UserDto,
            account::PersonDto,
            account::HouseholdDto,
            account::AccountAccessDto,
            account::SessionDto,
            account::SecurityEventDto,
            two_factor::TotpSetupResponse,
            two_factor::CodeRequest,
            two_factor::DisableRequest,
            two_factor::RecoveryCodesResponse,
        ))
    )]
    struct Doc;
    Doc::openapi()
}
