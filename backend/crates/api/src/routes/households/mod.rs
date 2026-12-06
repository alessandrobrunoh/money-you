//! Household, people, accounts, grants, ownership shares, invitations, approvals, preferences, notifications
//! (docs/features/08-conti-famiglia.md, 1.8 / 1.10 for preferences).

use axum::Router;

use crate::state::AppState;

mod accounts;
mod approvals;
mod household;
mod invitations;
pub mod jobs;
mod members;
mod notifications;
mod preferences;
mod shared;

pub use notifications::{notify, notify_account};

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(household::router())
        .merge(accounts::router())
        .merge(members::router())
        .merge(invitations::router())
        .merge(approvals::router())
        .merge(preferences::router())
        .merge(notifications::router())
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]). Filled in module by module.
pub fn openapi() -> utoipa::openapi::OpenApi {
    utoipa::openapi::OpenApi::default()
}
