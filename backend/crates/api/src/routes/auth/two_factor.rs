//! Two-step verification (1.5): TOTP enrolment, recovery codes, and the code checks used by login and strong auth.
//!
//! The TOTP secret sits in `totp_factors.secret` as base32 plain text for now. The schema documents the column as
//! encrypted ("cifrato"): before production it must be encrypted at rest with a KMS-held key and decrypted only in
//! [`load_secret`]. Recovery codes are stored as SHA-256 hashes and shown once.
//!
//! Replay protection is durable: `totp_factors.last_used_step` keeps the last accepted time step and a code is
//! accepted only for a later one, with a conditional UPDATE, so two instances (or two concurrent requests) can
//! never both accept the same code.

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use chrono::Utc;
use entity::{recovery_codes, totp_factors, users};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait,
    QueryFilter, Set, TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{
    security_event,
    throttle::{self, AuthError, AuthResult},
    verify_blocking,
};
use crate::{
    auth::{AuthUser, tokens, totp},
    error::{ApiError, ApiResult},
    mail,
    state::AppState,
};

const ALREADY_ENABLED: &str = "La verifica in due passaggi è già attiva";
const NOT_ENABLED: &str = "La verifica in due passaggi non è attiva";

// ---------- DTOs ----------

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TotpSetupResponse {
    /// Base32 secret, for manual entry.
    pub secret: String,
    /// `otpauth://` URI to render as a QR code.
    pub otpauth_uri: String,
    /// Code length.
    #[schema(example = 6)]
    pub digits: u32,
    /// Seconds each code lasts.
    #[schema(example = 30)]
    pub period: i64,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[schema(as = TotpCodeRequest)]
pub struct CodeRequest {
    /// Current 6-digit code from the authenticator app.
    #[validate(length(min = 6, max = 16, message = "Codice non valido"))]
    #[schema(example = "123456")]
    pub code: String,
}

/// Exactly one of `code` or `password`.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[schema(as = TotpDisableRequest)]
pub struct DisableRequest {
    /// Current 6-digit code from the authenticator app.
    #[validate(length(min = 6, max = 16, message = "Codice non valido"))]
    #[schema(example = "123456")]
    pub code: Option<String>,
    /// The account password.
    #[validate(length(min = 1, max = 256, message = "Inserisci la password"))]
    #[schema(format = Password)]
    pub password: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryCodesResponse {
    /// Shown once: only their hashes are stored.
    pub recovery_codes: Vec<String>,
}

// ---------- handlers ----------

/// `POST /auth/totp/setup`: start (or restart) enrolment with a fresh secret. Needs strong auth; 409 when two-step
/// verification is already on (disable it first).
#[utoipa::path(
    post,
    path = "/auth/totp/setup",
    tag = "auth",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Nuovo segreto da aggiungere all'app di autenticazione", body = TotpSetupResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`strong_auth_required`: serve `POST /auth/strong-auth`", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Verifica in due passaggi già attiva", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn setup(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<TotpSetupResponse>> {
    user.require_strong_auth()?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if account.totp_enabled {
        return Err(ApiError::Conflict(ALREADY_ENABLED.into()));
    }
    let secret = totp::generate_secret();
    let txn = state.db.begin().await?;
    totp_factors::Entity::delete_by_id(user.user_id).exec(&txn).await?;
    totp_factors::ActiveModel {
        user_id: Set(user.user_id),
        secret: Set(secret.clone()),
        confirmed_at: Set(None),
        created_at: Set(Utc::now().into()),
        last_used_step: Set(None),
    }
    .insert(&txn)
    .await?;
    txn.commit().await?;
    Ok(Json(TotpSetupResponse {
        otpauth_uri: totp::otpauth_uri(&secret, &account.email),
        secret,
        digits: totp::DIGITS,
        period: totp::PERIOD,
    }))
}

/// `POST /auth/totp/confirm {code}`: the first code from the app turns two-step verification on and returns
/// 10 recovery codes (shown once).
#[utoipa::path(
    post,
    path = "/auth/totp/confirm",
    tag = "auth",
    security(("bearer" = [])),
    request_body = CodeRequest,
    responses(
        (status = 200, description = "Verifica attiva; codici di recupero mostrati una sola volta", body = RecoveryCodesResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`invalid_code`: codice errato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Configurazione non avviata o verifica già attiva", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
        (status = 429, description = "Troppi codici errati (`Retry-After`)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn confirm(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    Json(req): Json<CodeRequest>,
) -> AuthResult<Json<RecoveryCodesResponse>> {
    req.validate()?;
    let factor = totp_factors::Entity::find_by_id(user.user_id)
        .one(&state.db)
        .await?
        .ok_or(ApiError::Conflict("Avvia prima la configurazione della verifica in due passaggi".into()))?;
    if factor.confirmed_at.is_some() {
        return Err(ApiError::Conflict(ALREADY_ENABLED.into()).into());
    }
    if !check_code(&state.db, user.user_id, &factor, &req.code).await? {
        return Err(ApiError::forbidden("invalid_code").into());
    }

    let txn = state.db.begin().await?;
    // Only `confirmed_at` is written: the step the check just stored stays.
    let mut active = factor.into_active_model();
    active.confirmed_at = Set(Some(Utc::now().into()));
    active.update(&txn).await?;
    set_totp_enabled(&txn, user.user_id, true).await?;
    let codes = replace_recovery_codes(&txn, user.user_id).await?;
    security_event(&txn, Some(user.user_id), "totp_enabled", &headers).await?;
    txn.commit().await?;
    Ok(Json(RecoveryCodesResponse { recovery_codes: codes }))
}

/// `POST /auth/totp/disable {code | password}`: turn two-step verification off. Needs strong auth plus a current
/// code or the password; removes the secret and the recovery codes and emails a security notice.
#[utoipa::path(
    post,
    path = "/auth/totp/disable",
    tag = "auth",
    security(("bearer" = [])),
    request_body = DisableRequest,
    responses(
        (status = 204, description = "Verifica in due passaggi disattivata"),
        (status = 400, description = "Serve `code` oppure `password`, uno solo", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`strong_auth_required`, oppure `invalid_credentials`: codice o password errati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Verifica in due passaggi non attiva", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
        (status = 429, description = "Troppi codici errati (`Retry-After`)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn disable(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    Json(req): Json<DisableRequest>,
) -> AuthResult<StatusCode> {
    req.validate()?;
    user.require_strong_auth()?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if !account.totp_enabled {
        return Err(ApiError::Conflict(NOT_ENABLED.into()).into());
    }
    let ok = match (req.code, req.password) {
        (Some(code), None) => verify_code(&state.db, user.user_id, &code).await?,
        (None, Some(password)) => verify_blocking(password, account.password_hash.clone()).await?,
        _ => return Err(ApiError::BadRequest("Inserisci il codice dell'app oppure la password".into()).into()),
    };
    if !ok {
        security_event(&state.db, Some(user.user_id), "totp_disable_failed", &headers).await?;
        return Err(ApiError::forbidden("invalid_credentials").into());
    }

    let txn = state.db.begin().await?;
    totp_factors::Entity::delete_by_id(user.user_id).exec(&txn).await?;
    recovery_codes::Entity::delete_many().filter(recovery_codes::Column::UserId.eq(user.user_id)).exec(&txn).await?;
    set_totp_enabled(&txn, user.user_id, false).await?;
    security_event(&txn, Some(user.user_id), "totp_disabled", &headers).await?;
    let (subject, body) = mail::templates::totp_disabled(&state.config.public_app_url);
    mail::enqueue(&txn, &account.email, &subject, &body, "totp_disabled").await?;
    txn.commit().await?;
    mail::spawn_delivery(&state);
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /auth/recovery-codes/regenerate`: replace every recovery code with 10 new ones. Needs strong auth.
#[utoipa::path(
    post,
    path = "/auth/recovery-codes/regenerate",
    tag = "auth",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Nuovi codici di recupero (i precedenti smettono di valere)", body = RecoveryCodesResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`strong_auth_required`: serve `POST /auth/strong-auth`", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Verifica in due passaggi non attiva", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn regenerate_recovery_codes(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
) -> ApiResult<Json<RecoveryCodesResponse>> {
    user.require_strong_auth()?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if !account.totp_enabled {
        return Err(ApiError::Conflict(NOT_ENABLED.into()));
    }
    let txn = state.db.begin().await?;
    let codes = replace_recovery_codes(&txn, user.user_id).await?;
    security_event(&txn, Some(user.user_id), "recovery_codes_regenerated", &headers).await?;
    txn.commit().await?;
    Ok(Json(RecoveryCodesResponse { recovery_codes: codes }))
}

// ---------- checks used by login and strong auth ----------

/// Check a code against the user's confirmed factor. Wrong codes are counted (10 per 5 minutes, then 429) and a
/// code is accepted at most once (no replay within its validity window, see [`accept_step`]).
pub(super) async fn verify_code(db: &impl ConnectionTrait, user_id: Uuid, code: &str) -> AuthResult<bool> {
    throttle::check_code_attempts(user_id)?;
    let factor = totp_factors::Entity::find_by_id(user_id)
        .filter(totp_factors::Column::ConfirmedAt.is_not_null())
        .one(db)
        .await?;
    match factor {
        Some(factor) => check_code(db, user_id, &factor, code).await,
        None => {
            throttle::record_code_failure(user_id);
            Ok(false)
        }
    }
}

/// Spend one of the user's recovery codes; `false` when it is unknown or already used.
pub(super) async fn consume_recovery_code(db: &impl ConnectionTrait, user_id: Uuid, code: &str) -> AuthResult<bool> {
    throttle::check_code_attempts(user_id)?;
    let hash = tokens::hash_token(&totp::normalize_recovery_code(code));
    let result = recovery_codes::Entity::update_many()
        .col_expr(
            recovery_codes::Column::UsedAt,
            Expr::value(chrono::DateTime::<chrono::FixedOffset>::from(Utc::now())),
        )
        .filter(recovery_codes::Column::UserId.eq(user_id))
        .filter(recovery_codes::Column::CodeHash.eq(hash))
        .filter(recovery_codes::Column::UsedAt.is_null())
        .exec(db)
        .await?;
    let ok = result.rows_affected == 1;
    if !ok {
        throttle::record_code_failure(user_id);
    }
    Ok(ok)
}

/// Unused recovery codes left.
pub(super) async fn remaining_recovery_codes(db: &impl ConnectionTrait, user_id: Uuid) -> ApiResult<u64> {
    Ok(recovery_codes::Entity::find()
        .filter(recovery_codes::Column::UserId.eq(user_id))
        .filter(recovery_codes::Column::UsedAt.is_null())
        .count(db)
        .await?)
}

async fn check_code(
    db: &impl ConnectionTrait,
    user_id: Uuid,
    factor: &totp_factors::Model,
    code: &str,
) -> AuthResult<bool> {
    throttle::check_code_attempts(user_id)?;
    let key = load_secret(factor)?;
    let ok = match totp::verify(&key, code, Utc::now().timestamp()) {
        Some(step) => accept_step(db, user_id, step).await?,
        None => false,
    };
    if !ok {
        throttle::record_code_failure(user_id);
    }
    Ok(ok)
}

/// The raw TOTP key. Decrypt here once the column is encrypted at rest (KMS).
fn load_secret(factor: &totp_factors::Model) -> Result<Vec<u8>, AuthError> {
    totp::decode_secret(&factor.secret)
        .ok_or_else(|| anyhow::anyhow!("malformed TOTP secret for user {}", factor.user_id).into())
}

async fn set_totp_enabled(db: &impl ConnectionTrait, user_id: Uuid, enabled: bool) -> ApiResult<()> {
    users::Entity::update_many()
        .col_expr(users::Column::TotpEnabled, Expr::value(enabled))
        .col_expr(users::Column::UpdatedAt, Expr::value(chrono::DateTime::<chrono::FixedOffset>::from(Utc::now())))
        .filter(users::Column::Id.eq(user_id))
        .exec(db)
        .await?;
    Ok(())
}

/// Delete the user's recovery codes and store 10 new ones; returns them in clear (shown once).
async fn replace_recovery_codes(db: &impl ConnectionTrait, user_id: Uuid) -> ApiResult<Vec<String>> {
    recovery_codes::Entity::delete_many().filter(recovery_codes::Column::UserId.eq(user_id)).exec(db).await?;
    let codes = totp::generate_recovery_codes();
    let now = Utc::now();
    let rows = codes.iter().map(|code| recovery_codes::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(user_id),
        code_hash: Set(tokens::hash_token(&totp::normalize_recovery_code(code))),
        used_at: Set(None),
        created_at: Set(now.into()),
    });
    recovery_codes::Entity::insert_many(rows).exec(db).await?;
    Ok(codes)
}

// ---------- replay guard ----------

/// Accept `step` only if it is later than the last one this user used, recording it in the same statement
/// (`UPDATE … WHERE last_used_step IS NULL OR last_used_step < step`): of two concurrent checks of one code, on
/// any instance, exactly one wins. A new secret (setup) starts with no step.
async fn accept_step(db: &impl ConnectionTrait, user_id: Uuid, step: i64) -> ApiResult<bool> {
    let result = totp_factors::Entity::update_many()
        .col_expr(totp_factors::Column::LastUsedStep, Expr::value(step))
        .filter(totp_factors::Column::UserId.eq(user_id))
        .filter(
            Condition::any()
                .add(totp_factors::Column::LastUsedStep.is_null())
                .add(totp_factors::Column::LastUsedStep.lt(step)),
        )
        .exec(db)
        .await?;
    Ok(result.rows_affected == 1)
}
