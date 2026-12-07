//! In-app notifications for the caller's persons, plus [`notify`] for other modules to create them.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::notifications;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::shared::{live_grants, user_persons};
use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/notifications", get(list))
        .route("/notifications/read-all", post(read_all))
        .route("/notifications/{id}/read", post(read_one))
}

/// Send an in-app notification to one person. `link` is an app route such as `/approvals/{id}`.
pub async fn notify(
    db: &impl ConnectionTrait,
    person_id: Uuid,
    title: &str,
    body: &str,
    link: Option<&str>,
) -> ApiResult<()> {
    notifications::ActiveModel {
        id: Set(Uuid::now_v7()),
        person_id: Set(person_id),
        title: Set(title.into()),
        body: Set(body.into()),
        link: Set(link.map(Into::into)),
        read_at: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(db)
    .await?;
    Ok(())
}

/// Notify every person who can see the account (a live grant always includes `account.view`); returns how many.
pub async fn notify_account(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    title: &str,
    body: &str,
    link: Option<&str>,
) -> ApiResult<usize> {
    let people = live_grants(db, account_id).await?;
    for (_, person) in &people {
        notify(db, person.id, title, body, link).await?;
    }
    Ok(people.len())
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
#[into_params(parameter_in = Query, rename_all = "camelCase")]
pub struct ListQuery {
    /// Only unread notifications.
    #[serde(default)]
    pub unread: bool,
    /// How many, newest first (default 50, max 200).
    #[param(minimum = 1, maximum = 200)]
    pub limit: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Notification)]
pub struct NotificationDto {
    pub id: Uuid,
    /// The caller's person it was sent to (one per household).
    pub person_id: Uuid,
    #[schema(example = "Richiesta approvata")]
    pub title: String,
    #[schema(example = "Conto cointestato · modifica delle quote")]
    pub body: String,
    /// App route to open, such as `/approvals/{id}`.
    pub link: Option<String>,
    pub read: bool,
    pub read_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
}

impl From<notifications::Model> for NotificationDto {
    fn from(n: notifications::Model) -> Self {
        Self {
            id: n.id,
            person_id: n.person_id,
            title: n.title,
            body: n.body,
            link: n.link,
            read: n.read_at.is_some(),
            read_at: n.read_at,
            created_at: n.created_at,
        }
    }
}

async fn person_ids(state: &AppState, user: &AuthUser) -> ApiResult<Vec<Uuid>> {
    Ok(user_persons(&state.db, user.user_id).await?.into_iter().map(|p| p.id).collect())
}

/// Newest first; `?unread=true` keeps only unread ones; `?limit=` (default 50, max 200).
#[utoipa::path(
    get,
    path = "/notifications",
    operation_id = "listNotifications",
    tag = "households",
    security(("bearer" = [])),
    params(ListQuery),
    responses(
        (status = 200, description = "Notifiche, dalla più recente", body = Vec<NotificationDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<NotificationDto>>> {
    let ids = person_ids(&state, &user).await?;
    if ids.is_empty() {
        return Ok(Json(vec![]));
    }
    let mut query = notifications::Entity::find().filter(notifications::Column::PersonId.is_in(ids));
    if q.unread {
        query = query.filter(notifications::Column::ReadAt.is_null());
    }
    let rows = query
        .order_by_desc(notifications::Column::CreatedAt)
        .limit(q.limit.unwrap_or(50).clamp(1, 200))
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Mark one notification read (no-op when it already is).
#[utoipa::path(
    post,
    path = "/notifications/{id}/read",
    operation_id = "readNotification",
    tag = "households",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Notifica")),
    responses(
        (status = 204, description = "Notifica letta"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Notifica non trovata", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn read_one(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let ids = person_ids(&state, &user).await?;
    let notification = notifications::Entity::find_by_id(id)
        .one(&state.db)
        .await?
        .filter(|n| ids.contains(&n.person_id))
        .ok_or(ApiError::NotFound("notification"))?;
    if notification.read_at.is_none() {
        notifications::Entity::update_many()
            .col_expr(notifications::Column::ReadAt, Expr::value(DateTime::<FixedOffset>::from(Utc::now())))
            .filter(notifications::Column::Id.eq(id))
            .exec(&state.db)
            .await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Mark every notification of the caller read.
#[utoipa::path(
    post,
    path = "/notifications/read-all",
    operation_id = "readAllNotifications",
    tag = "households",
    security(("bearer" = [])),
    responses(
        (status = 204, description = "Tutte le notifiche lette"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn read_all(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    let ids = person_ids(&state, &user).await?;
    if !ids.is_empty() {
        notifications::Entity::update_many()
            .col_expr(notifications::Column::ReadAt, Expr::value(DateTime::<FixedOffset>::from(Utc::now())))
            .filter(notifications::Column::PersonId.is_in(ids))
            .filter(notifications::Column::ReadAt.is_null())
            .exec(&state.db)
            .await?;
    }
    Ok(StatusCode::NO_CONTENT)
}
