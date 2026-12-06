//! Data-source connections (3.1/3.2). v1 has no real integrations: creating a connection records which platform
//! and method feed the account, and `sync` only marks the attempt. Credentials are never accepted or returned:
//! request bodies reject unknown fields, and `secret_ref` (a vault pointer, set by a future integration) is only
//! exposed as `hasCredentials`.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, patch, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{connections, holdings, platforms};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait,
    QueryFilter, QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{Access, ctx, double_option, find_platform, one_of};
use crate::{
    audit,
    auth::AuthUser,
    error::{ApiError, ApiResult},
    routes::catalog::PlatformDto,
    state::AppState,
};

pub const METHODS: [&str; 6] = [
    "api_key",
    "psd2",
    "csv",
    "screenshot_ai",
    "manual",
    "wallet",
];
/// The SQL CHECK values; only the system sets the others.
#[cfg(test)]
const STATUSES: [&str; 5] = ["active", "syncing", "error", "expired", "disconnected"];
/// Statuses a user can set by hand: reconnect or disconnect.
const USER_STATUSES: [&str; 2] = ["active", "disconnected"];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/connections", get(list).post(create))
        .route(
            "/accounts/{account_id}/connections/{id}",
            patch(update).delete(remove),
        )
        .route("/accounts/{account_id}/connections/{id}/sync", post(sync))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionDto {
    pub id: Uuid,
    pub platform: Option<PlatformDto>,
    pub platform_id: Uuid,
    pub method: String,
    pub status: String,
    pub has_credentials: bool,
    pub verified_read_only: bool,
    pub last_sync_at: Option<DateTime<FixedOffset>>,
    pub consent_expires_at: Option<DateTime<FixedOffset>>,
    /// Whole days until the PSD2 consent expires (negative once expired).
    pub consent_days_left: Option<i64>,
    pub holdings: u64,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateConnection {
    pub platform_id: Uuid,
    pub method: String,
    pub consent_expires_at: Option<DateTime<FixedOffset>>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateConnection {
    pub status: Option<String>,
    /// Renewing a PSD2 consent moves this forward.
    #[serde(default, deserialize_with = "double_option")]
    pub consent_expires_at: Option<Option<DateTime<FixedOffset>>>,
}

async fn to_dto(db: &impl ConnectionTrait, c: connections::Model) -> ApiResult<ConnectionDto> {
    let platform = platforms::Entity::find_by_id(c.platform_id)
        .one(db)
        .await?
        .map(Into::into);
    let holdings = holdings::Entity::find()
        .filter(holdings::Column::ConnectionId.eq(c.id))
        .filter(holdings::Column::ClosedAt.is_null())
        .count(db)
        .await?;
    Ok(ConnectionDto {
        id: c.id,
        platform,
        platform_id: c.platform_id,
        method: c.method,
        status: c.status,
        has_credentials: c.secret_ref.is_some(),
        verified_read_only: c.verified_read_only,
        last_sync_at: c.last_sync_at,
        consent_days_left: c
            .consent_expires_at
            .map(|at| (at.with_timezone(&Utc) - Utc::now()).num_days()),
        consent_expires_at: c.consent_expires_at,
        holdings,
        created_at: c.created_at,
    })
}

async fn find(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    id: Uuid,
) -> ApiResult<connections::Model> {
    connections::Entity::find_by_id(id)
        .filter(connections::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("connection"))
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<ConnectionDto>>> {
    ctx(&state, &user, account_id, Access::View).await?;
    let rows = connections::Entity::find()
        .filter(connections::Column::AccountId.eq(account_id))
        .order_by_asc(connections::Column::CreatedAt)
        .all(&state.db)
        .await?;
    let mut out = Vec::with_capacity(rows.len());
    for c in rows {
        out.push(to_dto(&state.db, c).await?);
    }
    Ok(Json(out))
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateConnection>,
) -> ApiResult<(StatusCode, Json<ConnectionDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    one_of("method", &req.method, &METHODS)?;
    find_platform(&state.db, "platformId", req.platform_id).await?;
    let duplicate = connections::Entity::find()
        .filter(connections::Column::AccountId.eq(account_id))
        .filter(connections::Column::PlatformId.eq(req.platform_id))
        .filter(connections::Column::Method.eq(req.method.as_str()))
        .filter(connections::Column::Status.ne("disconnected"))
        .count(&state.db)
        .await?;
    if duplicate > 0 {
        return Err(ApiError::Conflict(
            "this platform is already connected with this method".into(),
        ));
    }
    let txn = state.db.begin().await?;
    let row = connections::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        platform_id: Set(req.platform_id),
        method: Set(req.method),
        status: Set("active".into()),
        secret_ref: Set(None),
        verified_read_only: Set(false),
        last_sync_at: Set(None),
        consent_expires_at: Set(req.consent_expires_at),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    let dto = to_dto(&txn, row).await?;
    audit::Event::on(&ctx, "connection.created", Some(dto.id))
        .after(&dto)
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateConnection>,
) -> ApiResult<Json<ConnectionDto>> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    if let Some(s) = req.status.as_deref() {
        one_of("status", s, &USER_STATUSES)?;
    }
    let existing = find(&state.db, account_id, id).await?;
    let before = (existing.status.clone(), existing.consent_expires_at);
    let mut am = existing.into_active_model();
    if let Some(s) = req.status {
        am.status = Set(s);
    }
    if let Some(at) = req.consent_expires_at {
        am.consent_expires_at = Set(at);
    }
    let txn = state.db.begin().await?;
    let dto = to_dto(&txn, am.update(&txn).await?).await?;
    audit::Event::on(&ctx, "connection.updated", Some(id))
        .before(before)
        .after(&dto)
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    let txn = state.db.begin().await?;
    // Holdings keep their data; `connection_id` is set to NULL by the foreign key.
    connections::Entity::delete_by_id(existing.id)
        .exec(&txn)
        .await?;
    audit::Event::on(&ctx, "connection.deleted", Some(id))
        .before(
            serde_json::json!({ "platformId": existing.platform_id, "method": existing.method }),
        )
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// No provider is called in v1: mark the sync and return the connection.
async fn sync(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ConnectionDto>> {
    ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    if existing.status == "disconnected" {
        return Err(ApiError::Conflict("connection is disconnected".into()));
    }
    if existing
        .consent_expires_at
        .is_some_and(|at| at.with_timezone(&Utc) <= Utc::now())
    {
        let mut am = existing.into_active_model();
        am.status = Set("expired".into());
        am.update(&state.db).await?;
        return Err(ApiError::Conflict(
            "consent expired: renew it before syncing".into(),
        ));
    }
    let mut am = existing.into_active_model();
    am.status = Set("active".into());
    am.last_sync_at = Set(Some(Utc::now().into()));
    let row = am.update(&state.db).await?;
    Ok(Json(to_dto(&state.db, row).await?))
}

#[cfg(test)]
mod tests {
    #[test]
    fn user_statuses_are_valid_statuses() {
        assert!(
            super::USER_STATUSES
                .iter()
                .all(|s| super::STATUSES.contains(s))
        );
    }
}
