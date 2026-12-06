//! Signing in and out: register, login (password, then the second factor when enabled), refresh with reuse
//! detection, logout, strong auth and password change.

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{sessions, users};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, Set, TransactionTrait,
    sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use validator::Validate;

use super::{
    DUMMY_HASH, DeviceInfo, TokenResponse, email, find_user_by_email, hash_blocking, open_session, revoke,
    revoke_all_except, security_event, security_event_with,
    throttle::{self, AuthError, AuthResult, ClientIp},
    two_factor, verify_blocking,
};
use crate::{
    auth::{AuthUser, tokens},
    domain::setup,
    error::{ApiError, ApiResult},
    mail,
    state::AppState,
};

/// A previous refresh token presented within this long after the rotation is treated as a client race (two tabs
/// refreshing at once) and only refused; later it means the token was copied, and the session is revoked.
/// Measured from `sessions.last_seen_at`, which only refresh updates.
const REUSE_GRACE: chrono::Duration = chrono::Duration::seconds(10);

// ---------- DTOs ----------

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RegisterRequest {
    #[validate(email(message = "Indirizzo email non valido"))]
    #[schema(format = "email", example = "mario.rossi@example.com")]
    pub email: String,
    /// 10 to 256 characters.
    #[validate(length(min = 10, max = 256, message = "La password deve avere da 10 a 256 caratteri"))]
    #[schema(format = Password, min_length = 10, max_length = 256)]
    pub password: String,
    #[validate(length(min = 1, max = 80, message = "Il nome deve avere da 1 a 80 caratteri"))]
    #[schema(example = "Mario Rossi", min_length = 1, max_length = 80)]
    pub display_name: String,
    /// Defaults to "La mia famiglia".
    #[validate(length(min = 1, max = 80, message = "Il nome deve avere da 1 a 80 caratteri"))]
    #[schema(min_length = 1, max_length = 80)]
    pub household_name: Option<String>,
    #[serde(flatten)]
    #[validate(nested)]
    pub device: DeviceInfo,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    #[validate(email(message = "Indirizzo email non valido"))]
    #[schema(format = "email", example = "mario.rossi@example.com")]
    pub email: String,
    #[validate(length(min = 1, max = 256, message = "Inserisci la password"))]
    #[schema(format = Password)]
    pub password: String,
    #[serde(flatten)]
    #[validate(nested)]
    pub device: DeviceInfo,
}

/// Second login step: the `mfaToken` plus exactly one of `code` or `recoveryCode`.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MfaLoginRequest {
    /// From the `POST /auth/login` challenge (valid 5 minutes).
    #[validate(length(min = 1, max = 2048, message = "Accesso scaduto: inserisci di nuovo email e password"))]
    pub mfa_token: String,
    /// 6-digit code from the authenticator app.
    #[validate(length(min = 6, max = 16, message = "Codice non valido"))]
    #[schema(example = "123456")]
    pub code: Option<String>,
    /// One of the single-use recovery codes.
    #[validate(length(min = 1, max = 32, message = "Codice di recupero non valido"))]
    pub recovery_code: Option<String>,
}

/// `POST /auth/login` answers the usual tokens, or the MFA challenge when two-step verification is on.
#[derive(Debug, Serialize, ToSchema)]
#[serde(untagged)]
pub enum LoginResponse {
    Tokens(TokenResponse),
    Mfa(MfaChallenge),
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MfaChallenge {
    /// Always `true`.
    pub mfa_required: bool,
    /// Pass to `POST /auth/login/mfa`.
    pub mfa_token: String,
    /// MFA-token lifetime in seconds.
    #[schema(example = 300)]
    pub expires_in: i64,
    /// Always `["totp", "recovery_code"]`.
    #[schema(value_type = Vec<String>)]
    pub methods: [&'static str; 2],
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RefreshRequest {
    pub refresh_token: String,
}

/// Step-up: exactly one of `password` or `code` (TOTP, only when two-step verification is on). Unlocks sensitive
/// actions on this session for 5 minutes.
#[derive(Debug, Deserialize, Validate, ToSchema)]
pub struct StrongAuthRequest {
    /// The account password.
    #[validate(length(min = 1, max = 256, message = "Inserisci la password"))]
    #[schema(format = Password)]
    pub password: Option<String>,
    /// Current 6-digit code from the authenticator app.
    #[validate(length(min = 6, max = 16, message = "Codice non valido"))]
    #[schema(example = "123456")]
    pub code: Option<String>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordRequest {
    /// Step-up: the password in use now.
    #[schema(format = Password)]
    pub current_password: String,
    /// 10 to 256 characters.
    #[schema(format = Password, min_length = 10, max_length = 256)]
    #[validate(length(min = 10, max = 256, message = "La password deve avere da 10 a 256 caratteri"))]
    pub new_password: String,
}

// ---------- handlers ----------

/// Create a user with their household and personal account, open a session and email the verification link.
#[utoipa::path(
    post,
    path = "/auth/register",
    tag = "auth",
    request_body = RegisterRequest,
    responses(
        (status = 201, description = "Utente creato, sessione aperta", body = TokenResponse),
        (status = 409, description = "Email già registrata", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn register(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<RegisterRequest>,
) -> ApiResult<(StatusCode, Json<TokenResponse>)> {
    req.validate()?;
    let email = req.email.trim().to_lowercase();
    if find_user_by_email(&state.db, &email).await?.is_some() {
        return Err(ApiError::Conflict("Questa email è già registrata".into()));
    }
    let password_hash = hash_blocking(req.password).await?;

    let txn = state.db.begin().await?;
    let now = Utc::now();
    let user = users::ActiveModel {
        id: Set(uuid::Uuid::now_v7()),
        email: Set(email),
        password_hash: Set(password_hash),
        email_verified_at: Set(None),
        totp_enabled: Set(false),
        created_at: Set(now.into()),
        updated_at: Set(now.into()),
        ..Default::default()
    }
    .insert(&txn)
    .await?;
    let display_name = req.display_name.trim();
    let household_name = req.household_name.as_deref().map(str::trim).unwrap_or("La mia famiglia");
    let (household, person) = setup::household_for_user(&txn, user.id, display_name, household_name).await?;
    setup::account(
        &txn,
        setup::NewAccount {
            household_id: household.id,
            creator: &person,
            name: "Personale",
            kind: "personal",
            color: "primary",
            beneficiary_person_id: None,
        },
    )
    .await?;
    let tokens = open_session(&state, &txn, user.id, &req.device, &headers, false).await?;
    security_event(&txn, Some(user.id), "register", &headers).await?;
    email::queue_verification(&state, &txn, &user).await?;
    txn.commit().await?;
    mail::spawn_delivery(&state);
    Ok((StatusCode::CREATED, Json(tokens)))
}

/// Check the password. Without two-step verification this opens the session; with it, it returns an MFA token.
///
/// Clients tell the two answers apart by `mfaRequired`.
#[utoipa::path(
    post,
    path = "/auth/login",
    tag = "auth",
    request_body = LoginRequest,
    responses(
        (status = 200, description = "Token della sessione, oppure richiesta del secondo fattore", body = LoginResponse),
        (status = 401, description = "Credenziali errate", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
        (status = 429, description = "Troppi tentativi o account bloccato (`Retry-After`)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn login(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    Json(req): Json<LoginRequest>,
) -> AuthResult<Json<LoginResponse>> {
    req.validate()?;
    throttle::limit_ip("login", &ip)?;
    let email = req.email.trim().to_lowercase();
    let user = find_user_by_email(&state.db, &email).await?;
    if let Some(user) = &user {
        throttle::ensure_not_locked(user)?;
    }
    // Verify against a dummy hash when the user does not exist, so timing does not reveal registered emails.
    let phc = user.as_ref().map(|u| u.password_hash.clone()).unwrap_or_else(|| DUMMY_HASH.clone());
    let ok = verify_blocking(req.password, phc).await?;
    let user = match user {
        Some(user) if ok => user,
        Some(user) => return Err(login_failed(&state.db, &user, "login_failed", &headers).await),
        None => {
            security_event(&state.db, None, "login_failed", &headers).await?;
            return Err(ApiError::Unauthorized.into());
        }
    };

    if user.totp_enabled {
        // The failure counter is only cleared once the second factor is in too.
        let (mfa_token, expires_in) =
            state.tokens.issue_mfa(user.id, req.device.device_name.clone(), req.device.platform.clone())?;
        security_event(&state.db, Some(user.id), "mfa_challenge", &headers).await?;
        return Ok(Json(LoginResponse::Mfa(MfaChallenge {
            mfa_required: true,
            mfa_token,
            expires_in,
            methods: ["totp", "recovery_code"],
        })));
    }

    let txn = state.db.begin().await?;
    throttle::clear_login_failures(&txn, &user).await?;
    let tokens = open_session(&state, &txn, user.id, &req.device, &headers, false).await?;
    security_event(&txn, Some(user.id), "login", &headers).await?;
    txn.commit().await?;
    Ok(Json(LoginResponse::Tokens(tokens)))
}

/// Second login step: exchange the MFA token and a TOTP or recovery code for a session.
#[utoipa::path(
    post,
    path = "/auth/login/mfa",
    tag = "auth",
    request_body = MfaLoginRequest,
    responses(
        (status = 200, description = "Sessione aperta", body = TokenResponse),
        (status = 400, description = "Serve `code` oppure `recoveryCode`, uno solo", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Token MFA scaduto o codice errato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
        (status = 429, description = "Troppi tentativi o account bloccato (`Retry-After`)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn login_mfa(
    State(state): State<AppState>,
    ip: ClientIp,
    headers: HeaderMap,
    Json(req): Json<MfaLoginRequest>,
) -> AuthResult<Json<TokenResponse>> {
    req.validate()?;
    throttle::limit_ip("login", &ip)?;
    let claims = state.tokens.verify_mfa(&req.mfa_token).ok_or(ApiError::Unauthorized)?;
    let user = users::Entity::find_by_id(claims.sub).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if !user.totp_enabled {
        return Err(ApiError::Unauthorized.into());
    }
    throttle::ensure_not_locked(&user)?;

    let method = match (req.code.as_deref(), req.recovery_code.as_deref()) {
        (Some(code), None) => two_factor::verify_code(&state.db, user.id, code).await?.then_some("totp"),
        (None, Some(code)) => {
            two_factor::consume_recovery_code(&state.db, user.id, code).await?.then_some("recovery_code")
        }
        _ => {
            return Err(ApiError::BadRequest("Inserisci il codice dell'app oppure un codice di recupero".into()).into());
        }
    };
    let Some(method) = method else {
        return Err(login_failed(&state.db, &user, "mfa_failed", &headers).await);
    };

    let txn = state.db.begin().await?;
    throttle::clear_login_failures(&txn, &user).await?;
    let device = DeviceInfo { device_name: claims.device_name, platform: claims.platform };
    let tokens = open_session(&state, &txn, user.id, &device, &headers, true).await?;
    security_event_with(&txn, Some(user.id), "login", &headers, json!({ "mfa": method })).await?;
    let used_recovery_code = method == "recovery_code";
    if used_recovery_code {
        let remaining = two_factor::remaining_recovery_codes(&txn, user.id).await?;
        security_event_with(&txn, Some(user.id), "recovery_code_used", &headers, json!({ "remaining": remaining }))
            .await?;
        let (subject, body) = mail::templates::recovery_code_used(&state.config.public_app_url, remaining);
        mail::enqueue(&txn, &user.email, &subject, &body, "recovery_code_used").await?;
    }
    txn.commit().await?;
    if used_recovery_code {
        mail::spawn_delivery(&state);
    }
    Ok(Json(tokens))
}

/// Rotate the refresh token: the old one stops working as soon as the new one is issued. Presenting an old one
/// later revokes the session (see [`REUSE_GRACE`]).
#[utoipa::path(
    post,
    path = "/auth/refresh",
    tag = "auth",
    request_body = RefreshRequest,
    responses(
        (status = 200, description = "Nuovi token (il refresh token precedente smette di valere)", body = TokenResponse),
        (status = 401, description = "Refresh token non valido, scaduto o revocato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn refresh(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<RefreshRequest>,
) -> ApiResult<Json<TokenResponse>> {
    let presented = tokens::hash_token(&req.refresh_token);
    let Some(session) = sessions::Entity::find()
        .filter(sessions::Column::RefreshTokenHash.eq(presented.as_str()))
        .one(&state.db)
        .await?
    else {
        detect_reuse(&state.db, &presented, &headers).await?;
        return Err(ApiError::Unauthorized);
    };
    let now = Utc::now();
    if session.revoked_at.is_some() || session.expires_at < now {
        return Err(ApiError::Unauthorized);
    }
    let refresh_token = tokens::random_token();
    let (user_id, session_id) = (session.user_id, session.id);
    let mut active = session.into_active_model();
    active.refresh_token_hash = Set(tokens::hash_token(&refresh_token));
    active.previous_refresh_token_hash = Set(Some(presented));
    active.last_seen_at = Set(now.into());
    active.expires_at = Set((now + state.config.refresh_token_ttl).into());
    active.update(&state.db).await?;

    let (access_token, expires_in) = state.tokens.issue_access(user_id, session_id)?;
    Ok(Json(TokenResponse { access_token, refresh_token, token_type: "Bearer", expires_in, session_id }))
}

/// Sign out: revoke this session.
#[utoipa::path(
    post,
    path = "/auth/logout",
    tag = "auth",
    security(("bearer" = [])),
    responses(
        (status = 204, description = "Sessione chiusa"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn logout(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    revoke(&state.db, user.user_id, user.session_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Re-enter the password, or a TOTP code, to unlock sensitive actions on this session for a few minutes.
///
/// Endpoints that need it answer 403 `strong_auth_required` until this succeeds (valid 5 minutes).
#[utoipa::path(
    post,
    path = "/auth/strong-auth",
    tag = "auth",
    security(("bearer" = [])),
    request_body = StrongAuthRequest,
    responses(
        (status = 204, description = "Autenticazione forte valida per 5 minuti"),
        (status = 400, description = "Serve `password` oppure `code`, uno solo", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`invalid_credentials`: password o codice errati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
        (status = 429, description = "Troppi codici errati (`Retry-After`)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn strong_auth(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    Json(req): Json<StrongAuthRequest>,
) -> AuthResult<StatusCode> {
    req.validate()?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    let (ok, method) = match (req.password, req.code) {
        (Some(password), None) => (verify_blocking(password, account.password_hash).await?, "password"),
        (None, Some(code)) => {
            (account.totp_enabled && two_factor::verify_code(&state.db, user.user_id, &code).await?, "totp")
        }
        _ => return Err(ApiError::BadRequest("Inserisci la password oppure il codice dell'app".into()).into()),
    };
    if !ok {
        security_event_with(&state.db, Some(user.user_id), "strong_auth_failed", &headers, json!({ "method": method }))
            .await?;
        return Err(ApiError::forbidden("invalid_credentials").into());
    }
    sessions::Entity::update_many()
        .col_expr(sessions::Column::StrongAuthAt, Expr::value(DateTime::<FixedOffset>::from(Utc::now())))
        .filter(sessions::Column::Id.eq(user.session_id))
        .exec(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Change the password and sign out every other device.
#[utoipa::path(
    post,
    path = "/auth/password",
    tag = "auth",
    security(("bearer" = [])),
    request_body = ChangePasswordRequest,
    responses(
        (status = 204, description = "Password cambiata, altri dispositivi disconnessi"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`invalid_credentials`: password attuale errata", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn change_password(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    Json(req): Json<ChangePasswordRequest>,
) -> ApiResult<StatusCode> {
    req.validate()?;
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if !verify_blocking(req.current_password, account.password_hash.clone()).await? {
        return Err(ApiError::forbidden("invalid_credentials"));
    }
    let new_hash = hash_blocking(req.new_password).await?;
    let txn = state.db.begin().await?;
    let mut active = account.into_active_model();
    active.password_hash = Set(new_hash);
    active.updated_at = Set(Utc::now().into());
    active.update(&txn).await?;
    revoke_all_except(&txn, user.user_id, Some(user.session_id)).await?;
    security_event(&txn, Some(user.user_id), "password_changed", &headers).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- helpers ----------

/// Record a wrong password or second factor for an existing account: 401, or 429 when this failure locked it.
async fn login_failed(db: &impl ConnectionTrait, user: &users::Model, kind: &str, headers: &HeaderMap) -> AuthError {
    let result: ApiResult<AuthError> = async {
        security_event(db, Some(user.id), kind, headers).await?;
        Ok(match throttle::record_login_failure(db, user.id).await? {
            Some(until) => {
                security_event_with(db, Some(user.id), "account_locked", headers, json!({ "until": until })).await?;
                AuthError::locked_until(until)
            }
            None => ApiError::Unauthorized.into(),
        })
    }
    .await;
    result.unwrap_or_else(AuthError::from)
}

/// A refresh token that is no longer current: if it is some session's previous token, presented after the grace
/// period, the session is revoked as compromised.
async fn detect_reuse(db: &impl ConnectionTrait, presented: &str, headers: &HeaderMap) -> ApiResult<()> {
    let Some(session) = sessions::Entity::find()
        .filter(sessions::Column::PreviousRefreshTokenHash.eq(presented))
        .filter(sessions::Column::RevokedAt.is_null())
        .one(db)
        .await?
    else {
        return Ok(());
    };
    if Utc::now().signed_duration_since(session.last_seen_at) < REUSE_GRACE {
        return Ok(());
    }
    if revoke(db, session.user_id, session.id).await? {
        tracing::warn!(session_id = %session.id, user_id = %session.user_id, "refresh token reuse: session revoked");
        security_event_with(db, Some(session.user_id), "refresh_reuse", headers, json!({ "sessionId": session.id }))
            .await?;
    }
    Ok(())
}
