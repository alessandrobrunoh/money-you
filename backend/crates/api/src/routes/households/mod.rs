//! Household, people, accounts, grants, ownership shares, invitations, approvals, preferences, notifications.

use axum::Router;

use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
}
