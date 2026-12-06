use axum::{Json, Router, extract::State, routing::get};
use sea_orm::ConnectionTrait;
use serde::Serialize;
use utoipa::{OpenApi, ToSchema};

use crate::{error::ApiResult, state::AppState};

pub fn router() -> Router<AppState> {
    Router::new().route("/health", get(health))
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(paths(health), components(schemas(HealthDto)))]
    struct Doc;
    Doc::openapi()
}

#[derive(Serialize, ToSchema)]
pub struct HealthDto {
    /// Always `ok` when the service and the database answer.
    #[schema(example = "ok")]
    status: &'static str,
    /// API build version.
    #[schema(example = "0.1.0")]
    version: &'static str,
}

/// Liveness plus a database round trip.
#[utoipa::path(
    get,
    path = "/health",
    tag = "health",
    responses(
        (status = 200, description = "Servizio e database raggiungibili", body = HealthDto),
        (status = 500, description = "Database non raggiungibile"),
    )
)]
async fn health(State(state): State<AppState>) -> ApiResult<Json<HealthDto>> {
    state.db.execute_unprepared("SELECT 1").await?;
    Ok(Json(HealthDto { status: "ok", version: env!("CARGO_PKG_VERSION") }))
}
