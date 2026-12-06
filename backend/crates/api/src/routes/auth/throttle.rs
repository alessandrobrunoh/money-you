//! Brute-force protection for the auth endpoints.
//!
//! - **Per account** (persistent, `users.failed_login_count` / `locked_until`): every wrong password or second
//!   factor counts; the 5th consecutive failure locks the account for 15 minutes, and each further 5 failures lock
//!   it again for twice as long (30 min, 1 h, ... up to 24 h). A complete sign-in, or a password reset, clears it.
//! - **Per client IP** (in memory, per process): 20 attempts per 5 minutes per endpoint group (`login` covers both
//!   login steps, then `forgot-password` and `verify-resend`). The IP is the last `X-Forwarded-For` entry (the one
//!   the reverse proxy appended) or the socket peer when the server runs with `ConnectInfo`; when neither is known
//!   the IP limit is skipped rather than throttling every client as one.
//! - **Per user, second-factor codes** (in memory): 10 wrong TOTP/recovery codes per 5 minutes.
//!
//! Throttled requests answer **429** with `{ "error": { "code": "too_many_requests", "message", "details":
//! { "retryAfter": <seconds> } } }` and a `Retry-After` header. `error.rs` has no such variant, so this module
//! builds the response itself through [`AuthError`].

use std::{
    collections::HashMap,
    convert::Infallible,
    net::SocketAddr,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use axum::{
    Json,
    extract::{ConnectInfo, FromRequestParts},
    http::{HeaderValue, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::users;
use sea_orm::{ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, sea_query::Expr};
use serde_json::json;
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};

/// Consecutive failures that lock an account.
pub const MAX_FAILED_LOGINS: i32 = 5;
/// First lockout; each further one doubles.
const FIRST_LOCKOUT_MINUTES: i64 = 15;
/// Longest lockout.
const MAX_LOCKOUT_MINUTES: i64 = 24 * 60;

/// Attempts per IP and endpoint group within [`IP_WINDOW`].
const IP_MAX_ATTEMPTS: u32 = 20;
const IP_WINDOW: Duration = Duration::from_secs(5 * 60);

/// Wrong second-factor codes per user within [`CODE_WINDOW`].
const CODE_MAX_FAILURES: u32 = 10;
const CODE_WINDOW: Duration = Duration::from_secs(5 * 60);

/// Result of the auth handlers that can be throttled.
pub type AuthResult<T> = Result<T, AuthError>;

/// An [`ApiError`] or a 429.
#[derive(Debug)]
pub enum AuthError {
    Api(ApiError),
    TooManyRequests {
        /// Seconds until the client may try again.
        retry_after: u64,
    },
}

impl AuthError {
    /// 429 until `until`.
    pub fn locked_until(until: DateTime<FixedOffset>) -> Self {
        let seconds = until.signed_duration_since(Utc::now()).num_seconds().max(1);
        Self::TooManyRequests { retry_after: seconds as u64 }
    }
}

impl From<ApiError> for AuthError {
    fn from(error: ApiError) -> Self {
        Self::Api(error)
    }
}

impl From<sea_orm::DbErr> for AuthError {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Api(error.into())
    }
}

impl From<anyhow::Error> for AuthError {
    fn from(error: anyhow::Error) -> Self {
        Self::Api(error.into())
    }
}

impl From<validator::ValidationErrors> for AuthError {
    fn from(errors: validator::ValidationErrors) -> Self {
        Self::Api(errors.into())
    }
}

impl IntoResponse for AuthError {
    fn into_response(self) -> Response {
        match self {
            Self::Api(error) => error.into_response(),
            Self::TooManyRequests { retry_after } => {
                let body = json!({
                    "error": {
                        "code": "too_many_requests",
                        "message": "Troppi tentativi: riprova più tardi",
                        "details": { "retryAfter": retry_after },
                    }
                });
                let mut response = (StatusCode::TOO_MANY_REQUESTS, Json(body)).into_response();
                if let Ok(value) = HeaderValue::from_str(&retry_after.to_string()) {
                    response.headers_mut().insert(header::RETRY_AFTER, value);
                }
                response
            }
        }
    }
}

// ---------- per-IP limiter ----------

/// The caller's IP as far as the server can tell (see the module docs).
#[derive(Debug, Clone)]
pub struct ClientIp(pub Option<String>);

impl<S: Send + Sync> FromRequestParts<S> for ClientIp {
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let forwarded = parts
            .headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').map(str::trim).find(|ip| !ip.is_empty()))
            .map(|ip| ip.chars().take(64).collect::<String>());
        let peer = || parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|ConnectInfo(addr)| addr.ip().to_string());
        Ok(Self(forwarded.or_else(peer)))
    }
}

/// Count one attempt from this IP in `group`; 429 past the limit.
pub fn limit_ip(group: &str, ip: &ClientIp) -> AuthResult<()> {
    let Some(ip) = &ip.0 else { return Ok(()) };
    hit(&format!("ip:{group}:{ip}"), IP_MAX_ATTEMPTS, IP_WINDOW)
        .map_err(|retry_after| AuthError::TooManyRequests { retry_after })
}

// ---------- per-user code limiter ----------

/// 429 when the user already entered too many wrong codes recently.
pub fn check_code_attempts(user_id: Uuid) -> AuthResult<()> {
    match exceeded(&code_key(user_id), CODE_MAX_FAILURES, CODE_WINDOW) {
        Some(retry_after) => Err(AuthError::TooManyRequests { retry_after }),
        None => Ok(()),
    }
}

/// Remember a wrong code.
pub fn record_code_failure(user_id: Uuid) {
    let _ = hit(&code_key(user_id), u32::MAX, CODE_WINDOW);
}

fn code_key(user_id: Uuid) -> String {
    format!("code:{user_id}")
}

// ---------- fixed-window counters ----------

static WINDOWS: LazyLock<Mutex<HashMap<String, (u32, Instant)>>> = LazyLock::new(Default::default);

/// Count a hit on `key`; `Err(seconds to wait)` once more than `max` hits fall in the current window.
fn hit(key: &str, max: u32, window: Duration) -> Result<(), u64> {
    let now = Instant::now();
    let mut windows = WINDOWS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if windows.len() > 10_000 {
        windows.retain(|_, (_, start)| now.duration_since(*start) < window);
    }
    let entry = windows.entry(key.to_owned()).or_insert((0, now));
    if now.duration_since(entry.1) >= window {
        *entry = (0, now);
    }
    entry.0 = entry.0.saturating_add(1);
    if entry.0 > max { Err(retry_after(entry.1, window, now)) } else { Ok(()) }
}

/// `Some(seconds to wait)` when `key` already reached `max` hits in the current window (without counting one).
fn exceeded(key: &str, max: u32, window: Duration) -> Option<u64> {
    let now = Instant::now();
    let windows = WINDOWS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let (count, start) = windows.get(key)?;
    (now.duration_since(*start) < window && *count >= max).then(|| retry_after(*start, window, now))
}

fn retry_after(start: Instant, window: Duration, now: Instant) -> u64 {
    window.saturating_sub(now.duration_since(start)).as_secs().max(1)
}

// ---------- per-account lockout ----------

/// How long the account locks after reaching `failed_count` consecutive failures, if it does.
pub fn lockout_duration(failed_count: i32) -> Option<chrono::Duration> {
    if failed_count < MAX_FAILED_LOGINS || failed_count % MAX_FAILED_LOGINS != 0 {
        return None;
    }
    let lockouts = (failed_count / MAX_FAILED_LOGINS - 1).min(16) as u32;
    let minutes = (FIRST_LOCKOUT_MINUTES << lockouts).min(MAX_LOCKOUT_MINUTES);
    Some(chrono::Duration::minutes(minutes))
}

/// 429 while the account is locked.
pub fn ensure_not_locked(user: &users::Model) -> AuthResult<()> {
    match user.locked_until {
        Some(until) if until > Utc::now() => Err(AuthError::locked_until(until)),
        _ => Ok(()),
    }
}

/// Count a failed attempt; returns the lock end when this failure locked the account.
pub async fn record_login_failure(
    db: &impl ConnectionTrait,
    user_id: Uuid,
) -> ApiResult<Option<DateTime<FixedOffset>>> {
    // Scoped: its `min`/`max` would shadow the integer ones elsewhere in this file.
    use sea_orm::sea_query::ExprTrait as _;

    users::Entity::update_many()
        .col_expr(users::Column::FailedLoginCount, Expr::col(users::Column::FailedLoginCount).add(1))
        .filter(users::Column::Id.eq(user_id))
        .exec(db)
        .await?;
    let Some(user) = users::Entity::find_by_id(user_id).one(db).await? else { return Ok(None) };
    let Some(duration) = lockout_duration(user.failed_login_count) else { return Ok(None) };
    let until: DateTime<FixedOffset> = (Utc::now() + duration).into();
    users::Entity::update_many()
        .col_expr(users::Column::LockedUntil, Expr::value(until))
        .filter(users::Column::Id.eq(user_id))
        .exec(db)
        .await?;
    Ok(Some(until))
}

/// Reset the failure counter and any lock.
pub async fn clear_login_failures(db: &impl ConnectionTrait, user: &users::Model) -> ApiResult<()> {
    if user.failed_login_count == 0 && user.locked_until.is_none() {
        return Ok(());
    }
    users::Entity::update_many()
        .col_expr(users::Column::FailedLoginCount, Expr::value(0))
        .col_expr(users::Column::LockedUntil, Expr::value(Option::<DateTime<FixedOffset>>::None))
        .filter(users::Column::Id.eq(user.id))
        .exec(db)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lockouts_double_up_to_a_day() {
        assert_eq!(lockout_duration(1), None);
        assert_eq!(lockout_duration(4), None);
        assert_eq!(lockout_duration(5), Some(chrono::Duration::minutes(15)));
        assert_eq!(lockout_duration(6), None);
        assert_eq!(lockout_duration(10), Some(chrono::Duration::minutes(30)));
        assert_eq!(lockout_duration(15), Some(chrono::Duration::minutes(60)));
        assert_eq!(lockout_duration(45), Some(chrono::Duration::minutes(24 * 60)));
        assert_eq!(lockout_duration(5000), Some(chrono::Duration::minutes(24 * 60)));
    }

    #[test]
    fn fixed_window_counts_and_reports_the_wait() {
        let key = format!("test:{}", Uuid::now_v7());
        let window = Duration::from_secs(60);
        assert!(hit(&key, 2, window).is_ok());
        assert_eq!(exceeded(&key, 2, window), None);
        assert!(hit(&key, 2, window).is_ok());
        assert!(exceeded(&key, 2, window).is_some());
        let wait = hit(&key, 2, window).unwrap_err();
        assert!((1..=60).contains(&wait));
    }

    #[test]
    fn unknown_ip_is_not_limited() {
        for _ in 0..(IP_MAX_ATTEMPTS + 5) {
            assert!(limit_ip("test", &ClientIp(None)).is_ok());
        }
        let ip = ClientIp(Some(format!("ip-{}", Uuid::now_v7())));
        for _ in 0..IP_MAX_ATTEMPTS {
            assert!(limit_ip("test", &ip).is_ok());
        }
        assert!(matches!(limit_ip("test", &ip), Err(AuthError::TooManyRequests { .. })));
    }
}
