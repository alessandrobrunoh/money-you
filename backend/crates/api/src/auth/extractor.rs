use axum::{extract::FromRequestParts, http::request::Parts};
use axum_extra::{
    TypedHeader,
    headers::{Authorization, authorization::Bearer},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::sessions;
use sea_orm::EntityTrait;
use uuid::Uuid;

use crate::{
    error::{ApiError, ApiResult},
    state::AppState,
};

/// How long a strong authentication (password or TOTP re-entry) stays valid for sensitive actions.
pub const STRONG_AUTH_WINDOW: chrono::Duration = chrono::Duration::minutes(5);

/// The caller, resolved from `Authorization: Bearer <access token>` and a live session.
#[derive(Debug, Clone)]
pub struct AuthUser {
    pub user_id: Uuid,
    pub session_id: Uuid,
    pub strong_auth_at: Option<DateTime<FixedOffset>>,
}

impl AuthUser {
    /// Fail with 403 `strong_auth_required` unless the session re-authenticated within the window.
    pub fn require_strong_auth(&self) -> ApiResult<()> {
        match self.strong_auth_at {
            Some(at) if Utc::now().signed_duration_since(at) <= STRONG_AUTH_WINDOW => Ok(()),
            _ => Err(ApiError::forbidden("strong_auth_required")),
        }
    }

    pub fn has_recent_strong_auth(&self) -> bool {
        self.require_strong_auth().is_ok()
    }
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let TypedHeader(Authorization(bearer)) =
            TypedHeader::<Authorization<Bearer>>::from_request_parts(parts, state)
                .await
                .map_err(|_| ApiError::Unauthorized)?;
        let claims = state.tokens.verify_access(bearer.token()).ok_or(ApiError::Unauthorized)?;

        let session = sessions::Entity::find_by_id(claims.sid)
            .one(&state.db)
            .await?
            .ok_or(ApiError::Unauthorized)?;
        let now = Utc::now();
        if session.user_id != claims.sub || session.revoked_at.is_some() || session.expires_at < now {
            return Err(ApiError::Unauthorized);
        }

        Ok(Self { user_id: claims.sub, session_id: claims.sid, strong_auth_at: session.strong_auth_at })
    }
}
