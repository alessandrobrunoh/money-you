//! `/auth/**`: register, login, token refresh, logout, current user, device sessions, strong auth, password.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    routing::{delete, get, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{security_events, sessions, users};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use crate::{
    auth::{AuthUser, password, tokens},
    authz::{self, Permission, Role},
    domain::setup,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/register", post(register))
        .route("/auth/login", post(login))
        .route("/auth/refresh", post(refresh))
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(me))
        .route("/auth/sessions", get(list_sessions))
        .route("/auth/sessions/{id}", delete(revoke_session))
        .route("/auth/sessions/revoke-others", post(revoke_other_sessions))
        .route("/auth/strong-auth", post(strong_auth))
        .route("/auth/password", post(change_password))
}

// ---------- DTOs ----------

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct RegisterRequest {
    #[validate(email)]
    pub email: String,
    #[validate(length(min = 10, max = 256))]
    pub password: String,
    #[validate(length(min = 1, max = 80))]
    pub display_name: String,
    #[validate(length(min = 1, max = 80))]
    pub household_name: Option<String>,
    #[serde(flatten)]
    #[validate(nested)]
    pub device: DeviceInfo,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    #[validate(email)]
    pub email: String,
    #[validate(length(min = 1, max = 256))]
    pub password: String,
    #[serde(flatten)]
    #[validate(nested)]
    pub device: DeviceInfo,
}

#[derive(Debug, Default, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    #[validate(length(max = 120))]
    pub device_name: Option<String>,
    /// `web`, `ios`, `android`, `desktop`.
    #[validate(length(max = 20))]
    pub platform: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshRequest {
    pub refresh_token: String,
}

#[derive(Debug, Deserialize)]
pub struct PasswordCheck {
    pub password: String,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordRequest {
    pub current_password: String,
    #[validate(length(min = 10, max = 256))]
    pub new_password: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub token_type: &'static str,
    /// Access-token lifetime in seconds.
    pub expires_in: i64,
    pub session_id: Uuid,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeResponse {
    pub user: UserDto,
    pub person: PersonDto,
    pub household: HouseholdDto,
    pub accounts: Vec<AccountAccessDto>,
    pub active_account_id: Option<Uuid>,
    pub strong_auth_valid: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserDto {
    pub id: Uuid,
    pub email: String,
    pub email_verified: bool,
    pub totp_enabled: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonDto {
    pub id: Uuid,
    pub display_name: String,
    pub initials: String,
    pub color: String,
    pub household_role: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HouseholdDto {
    pub id: Uuid,
    pub name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountAccessDto {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub status: String,
    pub color: String,
    pub is_simulated: bool,
    pub role: Role,
    pub permissions: Vec<Permission>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDto {
    pub id: Uuid,
    pub device_name: String,
    pub platform: String,
    pub location: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub last_seen_at: DateTime<FixedOffset>,
    pub current: bool,
}

// ---------- handlers ----------

async fn register(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<RegisterRequest>,
) -> ApiResult<(StatusCode, Json<TokenResponse>)> {
    req.validate()?;
    let email = req.email.trim().to_lowercase();
    if find_user_by_email(&state.db, &email).await?.is_some() {
        return Err(ApiError::Conflict("email already registered".into()));
    }
    let password_hash = hash_blocking(req.password).await?;

    let txn = state.db.begin().await?;
    let now = Utc::now();
    let user = users::ActiveModel {
        id: Set(Uuid::now_v7()),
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
    let tokens = open_session(&state, &txn, user.id, &req.device, &headers).await?;
    security_event(&txn, Some(user.id), "register", &headers).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(tokens)))
}

async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<LoginRequest>,
) -> ApiResult<Json<TokenResponse>> {
    req.validate()?;
    let email = req.email.trim().to_lowercase();
    let user = find_user_by_email(&state.db, &email).await?;
    // Verify against a dummy hash when the user does not exist, so timing does not reveal registered emails.
    let phc = user.as_ref().map(|u| u.password_hash.clone()).unwrap_or_else(|| DUMMY_HASH.clone());
    let ok = verify_blocking(req.password, phc).await?;
    let Some(user) = user.filter(|_| ok) else {
        security_event(&state.db, None, "login_failed", &headers).await?;
        return Err(ApiError::Unauthorized);
    };

    let txn = state.db.begin().await?;
    let tokens = open_session(&state, &txn, user.id, &req.device, &headers).await?;
    security_event(&txn, Some(user.id), "login", &headers).await?;
    txn.commit().await?;
    Ok(Json(tokens))
}

/// Rotate the refresh token: the old one stops working as soon as the new one is issued.
async fn refresh(State(state): State<AppState>, Json(req): Json<RefreshRequest>) -> ApiResult<Json<TokenResponse>> {
    let session = sessions::Entity::find()
        .filter(sessions::Column::RefreshTokenHash.eq(tokens::hash_token(&req.refresh_token)))
        .one(&state.db)
        .await?
        .ok_or(ApiError::Unauthorized)?;
    let now = Utc::now();
    if session.revoked_at.is_some() || session.expires_at < now {
        return Err(ApiError::Unauthorized);
    }
    let refresh_token = tokens::random_token();
    let (user_id, session_id) = (session.user_id, session.id);
    let mut active = session.into_active_model();
    active.refresh_token_hash = Set(tokens::hash_token(&refresh_token));
    active.last_seen_at = Set(now.into());
    active.expires_at = Set((now + state.config.refresh_token_ttl).into());
    active.update(&state.db).await?;

    let (access_token, expires_in) = state.tokens.issue_access(user_id, session_id)?;
    Ok(Json(TokenResponse { access_token, refresh_token, token_type: "Bearer", expires_in, session_id }))
}

async fn logout(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    revoke(&state.db, user.user_id, user.session_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn me(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<MeResponse>> {
    let db = &state.db;
    let account = users::Entity::find_by_id(user.user_id).one(db).await?.ok_or(ApiError::Unauthorized)?;
    let ctx = authz::household(db, &user).await?;
    let household = entity::households::Entity::find_by_id(ctx.household_id)
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("household"))?;
    let prefs = entity::user_preferences::Entity::find_by_id(user.user_id).one(db).await?;

    let accounts: Vec<AccountAccessDto> = authz::visible_accounts(db, ctx.person.id)
        .await?
        .into_iter()
        .filter_map(|(a, g)| {
            let role = Role::parse(&g.role)?;
            Some(AccountAccessDto {
                id: a.id,
                name: a.name,
                kind: a.kind,
                status: a.status,
                color: a.color,
                is_simulated: a.is_simulated,
                role,
                permissions: authz::effective_permissions(role, &g.permission_overrides),
            })
        })
        .collect();
    let active_account_id = prefs
        .and_then(|p| p.active_account_id)
        .filter(|id| accounts.iter().any(|a| a.id == *id))
        .or_else(|| accounts.first().map(|a| a.id));

    Ok(Json(MeResponse {
        user: UserDto {
            id: account.id,
            email: account.email,
            email_verified: account.email_verified_at.is_some(),
            totp_enabled: account.totp_enabled,
        },
        person: PersonDto {
            id: ctx.person.id,
            display_name: ctx.person.display_name,
            initials: ctx.person.initials,
            color: ctx.person.color,
            household_role: ctx.person.household_role,
        },
        household: HouseholdDto { id: household.id, name: household.name },
        accounts,
        active_account_id,
        strong_auth_valid: user.has_recent_strong_auth(),
    }))
}

async fn list_sessions(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<SessionDto>>> {
    let rows = sessions::Entity::find()
        .filter(sessions::Column::UserId.eq(user.user_id))
        .filter(sessions::Column::RevokedAt.is_null())
        .filter(sessions::Column::ExpiresAt.gt(Utc::now()))
        .order_by_desc(sessions::Column::LastSeenAt)
        .all(&state.db)
        .await?;
    Ok(Json(
        rows.into_iter()
            .map(|s| SessionDto {
                current: s.id == user.session_id,
                id: s.id,
                device_name: s.device_name,
                platform: s.platform,
                location: s.location,
                created_at: s.created_at,
                last_seen_at: s.last_seen_at,
            })
            .collect(),
    ))
}

async fn revoke_session(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    if !revoke(&state.db, user.user_id, id).await? {
        return Err(ApiError::NotFound("session"));
    }
    security_event(&state.db, Some(user.user_id), "session_revoked", &headers).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn revoke_other_sessions(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    revoke_all_except(&state.db, user.user_id, Some(user.session_id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Re-enter the password to unlock sensitive actions on this session for a few minutes.
async fn strong_auth(
    State(state): State<AppState>,
    user: AuthUser,
    headers: HeaderMap,
    Json(req): Json<PasswordCheck>,
) -> ApiResult<StatusCode> {
    let account = users::Entity::find_by_id(user.user_id).one(&state.db).await?.ok_or(ApiError::Unauthorized)?;
    if !verify_blocking(req.password, account.password_hash).await? {
        security_event(&state.db, Some(user.user_id), "strong_auth_failed", &headers).await?;
        return Err(ApiError::forbidden("invalid_credentials"));
    }
    sessions::Entity::update_many()
        .col_expr(sessions::Column::StrongAuthAt, Expr::value(DateTime::<FixedOffset>::from(Utc::now())))
        .filter(sessions::Column::Id.eq(user.session_id))
        .exec(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Change the password and sign out every other device.
async fn change_password(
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

async fn open_session(
    state: &AppState,
    db: &impl ConnectionTrait,
    user_id: Uuid,
    device: &DeviceInfo,
    headers: &HeaderMap,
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
        mfa_verified: Set(false),
        // Signing in counts as a strong authentication.
        strong_auth_at: Set(Some(now.into())),
        created_at: Set(now.into()),
        last_seen_at: Set(now.into()),
        expires_at: Set((now + state.config.refresh_token_ttl).into()),
        revoked_at: Set(None),
        ..Default::default()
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
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(|s| s.chars().take(200).collect());
    security_events::ActiveModel {
        id: Set(Uuid::now_v7()),
        user_id: Set(user_id),
        kind: Set(kind.into()),
        ip: Set(header("x-forwarded-for")),
        user_agent: Set(header("user-agent")),
        detail: Set(serde_json::json!({})),
        created_at: Set(Utc::now().into()),
    }
    .insert(db)
    .await?;
    Ok(())
}
