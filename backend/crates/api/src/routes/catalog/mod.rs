//! Platforms and instruments with prices (global, read-only for users).

use axum::Router;

use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
}
