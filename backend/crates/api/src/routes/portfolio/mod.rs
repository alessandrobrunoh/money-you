//! Portfolio of an account: summary, categories, connections, holdings, transactions, PAC, alerts, imports, taxes.

use axum::Router;

use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
}
