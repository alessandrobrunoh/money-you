//! `/me/preferences`: active account, "Nascondi importi" and the AI data-sharing mode (1.8, 1.10, 2.1).

use axum::{Json, Router, extract::State, routing::get};
use chrono::Utc;
use entity::user_preferences;
use sea_orm::{ActiveModelTrait, ConnectionTrait, EntityTrait, IntoActiveModel, Set};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::shared::{invalid, user_persons};
use crate::{auth::AuthUser, authz, error::ApiResult, state::AppState};

pub fn router() -> Router<AppState> {
    Router::new().route("/me/preferences", get(get_preferences).patch(update_preferences))
}

const AI_MODES: &[&str] = &["on_device", "cloud_anonymized", "cloud_full"];

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UserPreferences)]
pub struct PreferencesDto {
    /// The account the app works on; falls back to the first visible account.
    pub active_account_id: Option<Uuid>,
    pub active_household_id: Option<Uuid>,
    /// "Nascondi importi".
    pub hide_amounts: bool,
    /// `on_device`, `cloud_anonymized` or `cloud_full`.
    #[schema(example = "cloud_anonymized")]
    pub ai_mode: String,
}

/// Only the fields sent change.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateUserPreferences)]
pub struct PreferencesPatch {
    /// An account the caller can see; also switches the active household to its own.
    pub active_account_id: Option<Uuid>,
    pub hide_amounts: Option<bool>,
    /// `on_device`, `cloud_anonymized` or `cloud_full`.
    #[schema(example = "on_device")]
    pub ai_mode: Option<String>,
}

async fn load_or_default(db: &impl ConnectionTrait, user_id: Uuid) -> ApiResult<user_preferences::Model> {
    Ok(user_preferences::Entity::find_by_id(user_id).one(db).await?.unwrap_or(user_preferences::Model {
        user_id,
        active_household_id: None,
        active_account_id: None,
        hide_amounts: false,
        ai_mode: "cloud_anonymized".into(),
        updated_at: Utc::now().into(),
    }))
}

async fn to_dto(state: &AppState, user: &AuthUser, prefs: user_preferences::Model) -> ApiResult<PreferencesDto> {
    // Only report an active account the caller can still see; otherwise their first visible one.
    let mut visible = Vec::new();
    for person in user_persons(&state.db, user.user_id).await? {
        visible.extend(authz::visible_accounts(&state.db, person.id).await?.into_iter().map(|(a, _)| a));
    }
    let active = prefs
        .active_account_id
        .and_then(|id| visible.iter().find(|a| a.id == id))
        .or_else(|| visible.iter().find(|a| Some(a.household_id) == prefs.active_household_id).or(visible.first()));
    Ok(PreferencesDto {
        active_account_id: active.map(|a| a.id),
        active_household_id: prefs.active_household_id.or(active.map(|a| a.household_id)),
        hide_amounts: prefs.hide_amounts,
        ai_mode: prefs.ai_mode,
    })
}

/// The caller's preferences (defaults until first saved).
#[utoipa::path(
    get,
    path = "/me/preferences",
    operation_id = "getPreferences",
    tag = "households",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Preferenze", body = PreferencesDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn get_preferences(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<PreferencesDto>> {
    let prefs = load_or_default(&state.db, user.user_id).await?;
    Ok(Json(to_dto(&state, &user, prefs).await?))
}

/// Switching the active account also switches the active household to the account's one.
#[utoipa::path(
    patch,
    path = "/me/preferences",
    operation_id = "updatePreferences",
    tag = "households",
    security(("bearer" = [])),
    request_body = PreferencesPatch,
    responses(
        (status = 200, description = "Preferenze salvate", body = PreferencesDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Modalità AI non valida", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update_preferences(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<PreferencesPatch>,
) -> ApiResult<Json<PreferencesDto>> {
    if let Some(mode) = &req.ai_mode
        && !AI_MODES.contains(&mode.as_str())
    {
        return Err(invalid(
            "aiMode",
            "one_of",
            "Modalità AI non valida: scegli sul dispositivo, cloud anonimizzato o cloud completo",
        ));
    }
    let account = match req.active_account_id {
        Some(id) => Some(authz::account(&state.db, &user, id).await?.account),
        None => None,
    };

    let existing = match user_preferences::Entity::find_by_id(user.user_id).one(&state.db).await? {
        Some(m) => m,
        None => {
            user_preferences::ActiveModel {
                user_id: Set(user.user_id),
                active_household_id: Set(None),
                active_account_id: Set(None),
                hide_amounts: Set(false),
                ai_mode: Set("cloud_anonymized".into()),
                updated_at: Set(Utc::now().into()),
            }
            .insert(&state.db)
            .await?
        }
    };
    let mut active = existing.into_active_model();
    if let Some(account) = &account {
        active.active_account_id = Set(Some(account.id));
        active.active_household_id = Set(Some(account.household_id));
    }
    if let Some(hide) = req.hide_amounts {
        active.hide_amounts = Set(hide);
    }
    if let Some(mode) = req.ai_mode {
        active.ai_mode = Set(mode);
    }
    active.updated_at = Set(Utc::now().into());
    let saved = active.update(&state.db).await?;
    Ok(Json(to_dto(&state, &user, saved).await?))
}
