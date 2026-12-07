//! Data-source connections (3.1/3.2). v1 has no real integrations: creating a connection records which platform
//! and method feed the account, and `sync` only marks the attempt. Credentials are never accepted or returned:
//! request bodies reject unknown fields, and `secret_ref` (a vault pointer, set by a future integration) is only
//! exposed as `hasCredentials`.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{connections, holdings, platforms};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
    QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{Access, ctx, double_option, find_platform, invalid, one_of};
use crate::{
    audit,
    auth::AuthUser,
    error::{ApiError, ApiResult},
    routes::catalog::PlatformDto,
    state::AppState,
};

pub const METHODS: [&str; 6] = ["api_key", "psd2", "csv", "screenshot_ai", "manual", "wallet"];
/// The SQL CHECK values; only the system sets the others.
#[cfg(test)]
const STATUSES: [&str; 5] = ["active", "syncing", "error", "expired", "disconnected"];
/// Statuses a user can set by hand: reconnect or disconnect.
const USER_STATUSES: [&str; 2] = ["active", "disconnected"];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/connections", get(list).post(create))
        .route("/accounts/{account_id}/connections/{id}", patch(update).delete(remove))
        .route("/accounts/{account_id}/connections/{id}/sync", post(sync))
}

/// A data source feeding the account: a platform and the method used to read it. Never carries credentials.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioConnection)]
pub struct ConnectionDto {
    pub id: Uuid,
    pub platform: Option<PlatformDto>,
    pub platform_id: Uuid,
    /// `api_key`, `psd2`, `csv`, `screenshot_ai`, `manual`, `wallet`.
    #[schema(example = "csv")]
    pub method: String,
    /// `active`, `syncing`, `error`, `expired`, `disconnected`.
    #[schema(example = "active")]
    pub status: String,
    pub has_credentials: bool,
    pub verified_read_only: bool,
    pub last_sync_at: Option<DateTime<FixedOffset>>,
    pub consent_expires_at: Option<DateTime<FixedOffset>>,
    /// Whole days until the PSD2 consent expires (negative once expired).
    pub consent_days_left: Option<i64>,
    /// Open holdings fed by this connection.
    pub holdings: u64,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreatePortfolioConnection)]
pub struct CreateConnection {
    pub platform_id: Uuid,
    /// `api_key`, `psd2`, `csv`, `screenshot_ai`, `manual`, `wallet`; one active connection per platform and method.
    #[schema(example = "csv")]
    pub method: String,
    /// PSD2 consent expiry, when known.
    pub consent_expires_at: Option<DateTime<FixedOffset>>,
}

/// Reconnect or disconnect, switch method, or renew the consent; absent fields are kept, `null` clears
/// `consentExpiresAt`.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = UpdatePortfolioConnection)]
pub struct UpdateConnection {
    /// `active` or `disconnected`.
    #[schema(example = "disconnected")]
    pub status: Option<String>,
    /// A method listed in the platform's `integrationMethods`. Switching drops the old method's credentials,
    /// read-only check and consent (unless `consentExpiresAt` is sent too).
    #[schema(example = "csv")]
    pub method: Option<String>,
    /// Renewing a PSD2 consent moves this forward.
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<DateTime<FixedOffset>>)]
    pub consent_expires_at: Option<Option<DateTime<FixedOffset>>>,
}

async fn to_dto(db: &impl ConnectionTrait, c: connections::Model) -> ApiResult<ConnectionDto> {
    let platform = platforms::Entity::find_by_id(c.platform_id).one(db).await?.map(Into::into);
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
        consent_days_left: c.consent_expires_at.map(|at| (at.with_timezone(&Utc) - Utc::now()).num_days()),
        consent_expires_at: c.consent_expires_at,
        holdings,
        created_at: c.created_at,
    })
}

async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<connections::Model> {
    connections::Entity::find_by_id(id)
        .filter(connections::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("connection"))
}

/// The account's connections, oldest first.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/connections",
    operation_id = "listPortfolioConnections",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Collegamenti", body = Vec<ConnectionDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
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

/// Connect a platform with a method. No credentials are accepted.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/connections",
    operation_id = "createPortfolioConnection",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateConnection,
    responses(
        (status = 201, description = "Collegamento creato", body = ConnectionDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Piattaforma già collegata con questo metodo", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Metodo non valido o piattaforma non trovata", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateConnection>,
) -> ApiResult<(StatusCode, Json<ConnectionDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    one_of("method", &req.method, &METHODS)?;
    find_platform(&state.db, ctx.household_id(), "platformId", req.platform_id).await?;
    let duplicate = connections::Entity::find()
        .filter(connections::Column::AccountId.eq(account_id))
        .filter(connections::Column::PlatformId.eq(req.platform_id))
        .filter(connections::Column::Method.eq(req.method.as_str()))
        .filter(connections::Column::Status.ne("disconnected"))
        .count(&state.db)
        .await?;
    if duplicate > 0 {
        return Err(ApiError::Conflict("Questa piattaforma è già collegata con questo metodo".into()));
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
    audit::Event::on(&ctx, "connection.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Reconnect, disconnect, switch method or renew the consent of a connection.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/connections/{id}",
    operation_id = "updatePortfolioConnection",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Collegamento"),
    ),
    request_body = UpdateConnection,
    responses(
        (status = 200, description = "Collegamento aggiornato", body = ConnectionDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o collegamento non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Piattaforma già collegata con questo metodo", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Stato o metodo non valido", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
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
    let method = req.method.filter(|m| *m != existing.method);
    if let Some(m) = method.as_deref() {
        one_of("method", m, &METHODS)?;
        let platform = platforms::Entity::find_by_id(existing.platform_id).one(&state.db).await?;
        if !platform.is_some_and(|p| p.integration_methods.iter().any(|x| x == m)) {
            return Err(invalid("method", "Questa piattaforma non si collega con questo metodo"));
        }
    }
    let status = req.status.clone().unwrap_or_else(|| existing.status.clone());
    let reconnects = status != "disconnected" && (method.is_some() || existing.status == "disconnected");
    if reconnects {
        let duplicate = connections::Entity::find()
            .filter(connections::Column::AccountId.eq(account_id))
            .filter(connections::Column::PlatformId.eq(existing.platform_id))
            .filter(connections::Column::Method.eq(method.as_deref().unwrap_or(&existing.method)))
            .filter(connections::Column::Status.ne("disconnected"))
            .filter(connections::Column::Id.ne(id))
            .count(&state.db)
            .await?;
        if duplicate > 0 {
            return Err(ApiError::Conflict("Questa piattaforma è già collegata con questo metodo".into()));
        }
    }
    let before = serde_json::json!({
        "status": existing.status,
        "method": existing.method,
        "consentExpiresAt": existing.consent_expires_at,
    });
    let mut am = existing.into_active_model();
    if let Some(s) = req.status {
        am.status = Set(s);
    }
    if let Some(m) = method {
        am.method = Set(m);
        am.secret_ref = Set(None);
        am.verified_read_only = Set(false);
        am.consent_expires_at = Set(None);
    }
    if let Some(at) = req.consent_expires_at {
        am.consent_expires_at = Set(at);
    }
    let txn = state.db.begin().await?;
    let dto = to_dto(&txn, am.update(&txn).await?).await?;
    audit::Event::on(&ctx, "connection.updated", Some(id)).before(before).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete a connection; its holdings keep their data.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/connections/{id}",
    operation_id = "deletePortfolioConnection",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Collegamento"),
    ),
    responses(
        (status = 204, description = "Collegamento eliminato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o collegamento non trovati", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    let txn = state.db.begin().await?;
    // Holdings keep their data; `connection_id` is set to NULL by the foreign key.
    connections::Entity::delete_by_id(existing.id).exec(&txn).await?;
    audit::Event::on(&ctx, "connection.deleted", Some(id))
        .before(serde_json::json!({ "platformId": existing.platform_id, "method": existing.method }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// No provider is called in v1: mark the sync and return the connection.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/connections/{id}/sync",
    operation_id = "syncPortfolioConnection",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Collegamento"),
    ),
    responses(
        (status = 200, description = "Sincronizzazione registrata", body = ConnectionDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o collegamento non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Collegamento disattivato o consenso scaduto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn sync(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ConnectionDto>> {
    ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    if existing.status == "disconnected" {
        return Err(ApiError::Conflict("Il collegamento è disattivato: riattivalo prima di sincronizzare".into()));
    }
    if existing.consent_expires_at.is_some_and(|at| at.with_timezone(&Utc) <= Utc::now()) {
        let mut am = existing.into_active_model();
        am.status = Set("expired".into());
        am.update(&state.db).await?;
        return Err(ApiError::Conflict("Il consenso è scaduto: rinnovalo prima di sincronizzare".into()));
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
        assert!(super::USER_STATUSES.iter().all(|s| super::STATUSES.contains(s)));
    }
}
