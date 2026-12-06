//! The AI agent: settings, automations, wakes, runs, reports, news, memory, suggestions, chat, usage.
//!
//! The agent is household-scoped and acts with the permissions of the person it works for (D9): it reads only
//! accounts where that person has `agent.use`, and everything dispositive becomes a suggestion that someone
//! with `agent.approve` applies. It never moves money (D2). Reasoning goes through [`engine::AgentEngine`]
//! (a deterministic mock in v1).

use axum::Router;

use crate::state::AppState;

mod automations;
mod chat;
pub mod engine;
pub mod jobs;
mod memory;
mod news;
mod reports;
pub mod rules;
mod runs;
mod settings;
mod shared;
mod suggestions;
mod wakes;

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(settings::router())
        .merge(automations::router())
        .merge(wakes::router())
        .merge(runs::router())
        .merge(reports::router())
        .merge(news::router())
        .merge(memory::router())
        .merge(suggestions::router())
        .merge(chat::router())
}
