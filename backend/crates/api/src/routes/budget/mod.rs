//! Monthly budget, expenses, recurring costs and loans.

use axum::Router;

use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
}
