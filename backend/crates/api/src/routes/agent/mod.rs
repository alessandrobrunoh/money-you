//! The AI agent: settings, automations, wakes, runs, reports, news, memory, suggestions, chat, usage.
//!
//! The agent is household-scoped and acts with the permissions of the person it works for (D9): it reads only
//! accounts where that person has `agent.use`, and everything dispositive becomes a suggestion that someone
//! with `agent.approve` applies. It never moves money (D2). Reasoning goes through [`engine::AgentEngine`]:
//! a deterministic mock, or an OpenAI-compatible provider ([`openai`]) when configured and allowed by the person's
//! privacy mode ([`privacy`]). [`jobs::run_due_wakes`] runs the scheduled wakes.

use axum::Router;

use crate::state::AppState;

mod automations;
mod chat;
pub mod engine;
pub mod jobs;
mod memory;
mod news;
pub mod openai;
mod parse;
pub mod privacy;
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

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]): each submodule documents its
/// own handlers and DTOs.
pub fn openapi() -> utoipa::openapi::OpenApi {
    let mut doc = settings::openapi();
    for part in [
        automations::openapi(),
        wakes::openapi(),
        runs::openapi(),
        reports::openapi(),
        news::openapi(),
        memory::openapi(),
        suggestions::openapi(),
        chat::openapi(),
    ] {
        doc.merge(part);
    }
    doc
}
