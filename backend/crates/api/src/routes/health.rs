use axum::{Json, Router, extract::State, routing::get};
use sea_orm::ConnectionTrait;
use serde_json::{Value, json};

use crate::{error::ApiResult, state::AppState};

pub fn router() -> Router<AppState> {
    Router::new().route("/health", get(health))
}

/// Liveness plus a database round trip.
async fn health(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    state.db.execute_unprepared("SELECT 1").await?;
    Ok(Json(json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION") })))
}
