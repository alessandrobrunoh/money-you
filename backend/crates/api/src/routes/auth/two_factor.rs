//! Two-step verification (1.5): TOTP enrolment, recovery codes, and the code checks used by login and strong auth.
//!
//! The TOTP secret sits in `totp_factors.secret` as base32 plain text for now. The schema documents the column as
//! encrypted ("cifrato"): before production it must be encrypted at rest with a KMS-held key and decrypted only in
//! [`load_secret`]. Recovery codes are stored as SHA-256 hashes and shown once.

use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
};

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use chrono::Utc;
use entity::{recovery_codes, totp_factors, users};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, Set,
    TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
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

// ---------- DTOs ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TotpSetupResponse {
    /// Base32 secret, for manual entry.
    pub secret: String,
    /// `otpauth://` URI to render as a QR code.
    pub otpauth_uri: String,
    pub digits: u32,
    pub period: i64,
}

#[derive(Debug, Deserialize, Validate)]
pub struct CodeRequest {
    #[validate(length(min = 6, max = 16))]
    pub code: String,
}

#[derive(Debug, Deserialize, Validate)]
pub struct DisableRequest {
    #[validate(length(min = 6, max = 16))]
    pub code: Option<String>,
    #[validate(length(min = 1, max = 256))]
    pub password: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryCodesResponse {
    /// Shown once: only their hashes are stored.
    pub recovery_codes: Vec<String>,
}

// ---------- handlers ----------

/// `POST /auth/totp/setup`: start (or restart) enrolment with a fresh secret. Needs strong auth; 409 when two-step
/// verification is already on (disable it first).
pub(super) async fn setup(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<TotpSetupResponse>> {
    user.require_strong_auth()?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if account.totp_enabled {
        return Err(ApiError::Conflict("two-step verification is already enabled".into()));
    }
    let secret = totp::generate_secret();
    let txn = state.db.begin().await?;
    totp_factors::Entity::delete_by_id(user.user_id).exec(&txn).await?;
    totp_factors::ActiveModel {
        user_id: Set(user.user_id),
        secret: Set(secret.clone()),
        confirmed_at: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    txn.commit().await?;
    forget_steps(user.user_id);
    Ok(Json(TotpSetupResponse {
        otpauth_uri: totp::otpauth_uri(&secret, &account.email),
        secret,
        digits: totp::DIGITS,
        period: totp::PERIOD,
    }))
}

/// `POST /auth/totp/confirm {code}`: the first code from the app turns two-step verification on and returns
/// 10 recovery codes (shown once).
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
        .ok_or(ApiError::Conflict("start the setup first".into()))?;
    if factor.confirmed_at.is_some() {
        return Err(ApiError::Conflict("two-step verification is already enabled".into()).into());
    }
    if !check_code(user.user_id, &factor, &req.code)? {
        return Err(ApiError::forbidden("invalid_code").into());
    }

    let txn = state.db.begin().await?;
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
        return Err(ApiError::Conflict("two-step verification is not enabled".into()).into());
    }
    let ok = match (req.code, req.password) {
        (Some(code), None) => verify_code(&state.db, user.user_id, &code).await?,
        (None, Some(password)) => verify_blocking(password, account.password_hash.clone()).await?,
        _ => return Err(ApiError::BadRequest("send either code or password".into()).into()),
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
    forget_steps(user.user_id);
    mail::spawn_delivery(&state);
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /auth/recovery-codes/regenerate`: replace every recovery code with 10 new ones. Needs strong auth.
pub(super) async fn regenerate_recovery_codes(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
) -> ApiResult<Json<RecoveryCodesResponse>> {
    user.require_strong_auth()?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if !account.totp_enabled {
        return Err(ApiError::Conflict("two-step verification is not enabled".into()));
    }
    let txn = state.db.begin().await?;
    let codes = replace_recovery_codes(&txn, user.user_id).await?;
    security_event(&txn, Some(user.user_id), "recovery_codes_regenerated", &headers).await?;
    txn.commit().await?;
    Ok(Json(RecoveryCodesResponse { recovery_codes: codes }))
}

// ---------- checks used by login and strong auth ----------

/// Check a code against the user's confirmed factor. Wrong codes are counted (10 per 5 minutes, then 429) and a
/// code is accepted at most once (no replay within its validity window).
pub(super) async fn verify_code(db: &impl ConnectionTrait, user_id: Uuid, code: &str) -> AuthResult<bool> {
    throttle::check_code_attempts(user_id)?;
    let factor = totp_factors::Entity::find_by_id(user_id)
        .filter(totp_factors::Column::ConfirmedAt.is_not_null())
        .one(db)
        .await?;
    match factor {
        Some(factor) => check_code(user_id, &factor, code),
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

fn check_code(user_id: Uuid, factor: &totp_factors::Model, code: &str) -> AuthResult<bool> {
    throttle::check_code_attempts(user_id)?;
    let key = load_secret(factor)?;
    let ok = totp::verify(&key, code, Utc::now().timestamp()).is_some_and(|step| accept_step(user_id, step));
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

/// Last accepted time step per user. In memory, so it only guards one process; a `totp_factors.last_used_step`
/// column would make it durable and shared between instances.
static LAST_STEP: LazyLock<Mutex<HashMap<Uuid, i64>>> = LazyLock::new(Default::default);

/// Accept `step` only if it is later than the last one this user used.
fn accept_step(user_id: Uuid, step: i64) -> bool {
    let mut last = LAST_STEP.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    match last.get(&user_id) {
        Some(previous) if *previous >= step => false,
        _ => {
            last.insert(user_id, step);
            true
        }
    }
}

fn forget_steps(user_id: Uuid) {
    LAST_STEP.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).remove(&user_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_step_is_accepted_once_and_never_an_earlier_one() {
        let user = Uuid::now_v7();
        assert!(accept_step(user, 100));
        assert!(!accept_step(user, 100));
        assert!(!accept_step(user, 99));
        assert!(accept_step(user, 101));
        forget_steps(user);
        assert!(accept_step(user, 50));
    }
}
