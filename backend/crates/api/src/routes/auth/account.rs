//! The signed-in user's own data: profile (`/auth/me`), device sessions (1.9) and the security log.

use crate::extract::Path;
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{security_events, sessions, users};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{revoke, revoke_all_except, security_event, two_factor};
use crate::{
    auth::AuthUser,
    authz::{self, Permission, Role},
    error::{ApiError, ApiResult},
    state::AppState,
};

const DEFAULT_EVENTS: u64 = 50;
const MAX_EVENTS: u64 = 200;

// ---------- DTOs ----------

/// The signed-in user with their person, household and the accounts they can see.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MeResponse {
    pub user: UserDto,
    pub person: PersonDto,
    pub household: HouseholdDto,
    /// Accounts the person holds a grant on, with the effective permissions.
    pub accounts: Vec<AccountAccessDto>,
    /// The saved active account when still visible, else the first one.
    pub active_account_id: Option<Uuid>,
    /// Whether this session re-authenticated within the last 5 minutes (`POST /auth/strong-auth`).
    pub strong_auth_valid: bool,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MeUser)]
pub struct UserDto {
    pub id: Uuid,
    #[schema(format = "email", example = "mario.rossi@example.com")]
    pub email: String,
    pub email_verified: bool,
    pub totp_enabled: bool,
    /// Unused recovery codes (0 when two-step verification is off).
    pub recovery_codes_remaining: u64,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MePerson)]
pub struct PersonDto {
    pub id: Uuid,
    #[schema(example = "Mario Rossi")]
    pub display_name: String,
    #[schema(example = "MR")]
    pub initials: String,
    #[schema(example = "#4F46E5")]
    pub color: String,
    /// Role in the household, such as `admin` or `member`.
    pub household_role: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MeHousehold)]
pub struct HouseholdDto {
    pub id: Uuid,
    #[schema(example = "La mia famiglia")]
    pub name: String,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MeAccount)]
pub struct AccountAccessDto {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub status: String,
    pub color: String,
    pub is_simulated: bool,
    /// `owner`, `co_owner`, `viewer`, `guardian`, `beneficiary`.
    #[schema(value_type = String, example = "owner")]
    pub role: Role,
    /// Effective permissions, such as `account.view` or `plan.approve`.
    #[schema(value_type = Vec<String>, example = json!(["account.view", "balance.view"]))]
    pub permissions: Vec<Permission>,
}

/// A signed-in device.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = DeviceSession)]
pub struct SessionDto {
    pub id: Uuid,
    #[schema(example = "iPhone di Mario")]
    pub device_name: String,
    /// `web`, `ios`, `android`, `desktop`.
    #[schema(example = "ios")]
    pub platform: String,
    pub location: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub last_seen_at: DateTime<FixedOffset>,
    /// The session making this request.
    pub current: bool,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct EventsQuery {
    /// How many events, newest first (default 50, max 200).
    #[param(minimum = 1, maximum = 200)]
    pub limit: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SecurityEventDto {
    pub id: Uuid,
    /// `register`, `login`, `login_failed`, `mfa_challenge`, `mfa_failed`, `account_locked`, `refresh_reuse`,
    /// `session_revoked`, `strong_auth_failed`, `password_changed`, `password_reset_requested`, `password_reset`,
    /// `email_verified`, `totp_enabled`, `totp_disabled`, `totp_disable_failed`, `recovery_code_used`,
    /// `recovery_codes_regenerated`.
    #[schema(example = "login")]
    pub kind: String,
    pub ip: Option<String>,
    pub user_agent: Option<String>,
    /// Extra data for the event kind; often `{}`.
    #[schema(value_type = Object)]
    pub detail: serde_json::Value,
    pub created_at: DateTime<FixedOffset>,
}

// ---------- handlers ----------

/// The signed-in user, their person and household, and the accounts they can see.
#[utoipa::path(
    get,
    path = "/auth/me",
    tag = "auth",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Utente collegato", body = MeResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn me(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<MeResponse>> {
    let db = &state.db;
    let account = users::Entity::find_by_id(user.user_id).one(db).await?.ok_or(ApiError::Unauthorized)?;
    let ctx = authz::household(db, &user).await?;
    let household = entity::households::Entity::find_by_id(ctx.household_id)
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("household"))?;
    let prefs = entity::user_preferences::Entity::find_by_id(user.user_id).one(db).await?;
    let recovery_codes_remaining =
        if account.totp_enabled { two_factor::remaining_recovery_codes(db, user.user_id).await? } else { 0 };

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
            recovery_codes_remaining,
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

/// The user's active device sessions, most recently used first.
#[utoipa::path(
    get,
    path = "/auth/sessions",
    tag = "auth",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Dispositivi collegati", body = Vec<SessionDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list_sessions(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<SessionDto>>> {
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

/// Sign out one of the user's devices (the current one included).
#[utoipa::path(
    delete,
    path = "/auth/sessions/{id}",
    tag = "auth",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Sessione da chiudere")),
    responses(
        (status = 204, description = "Sessione chiusa"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Sessione inesistente o già chiusa", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn revoke_session(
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

/// Sign out every device except this one.
#[utoipa::path(
    post,
    path = "/auth/sessions/revoke-others",
    tag = "auth",
    security(("bearer" = [])),
    responses(
        (status = 204, description = "Altri dispositivi disconnessi"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn revoke_other_sessions(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    revoke_all_except(&state.db, user.user_id, Some(user.session_id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `GET /auth/security-events?limit=`: the caller's own security log, newest first.
#[utoipa::path(
    get,
    path = "/auth/security-events",
    tag = "auth",
    security(("bearer" = [])),
    params(EventsQuery),
    responses(
        (status = 200, description = "Registro di sicurezza, dal più recente", body = Vec<SecurityEventDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list_security_events(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<EventsQuery>,
) -> ApiResult<Json<Vec<SecurityEventDto>>> {
    let limit = query.limit.unwrap_or(DEFAULT_EVENTS).clamp(1, MAX_EVENTS);
    let rows = security_events::Entity::find()
        .filter(security_events::Column::UserId.eq(user.user_id))
        .order_by_desc(security_events::Column::CreatedAt)
        .order_by_desc(security_events::Column::Id)
        .limit(limit)
        .all(&state.db)
        .await?;
    Ok(Json(
        rows.into_iter()
            .map(|e| SecurityEventDto {
                id: e.id,
                kind: e.kind,
                ip: e.ip,
                user_agent: e.user_agent,
                detail: e.detail,
                created_at: e.created_at,
            })
            .collect(),
    ))
}
