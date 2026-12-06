//! The AI agent: settings, automations, wakes, runs, reports, news, memory, suggestions, chat, usage.

use axum::Router;

use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
}
