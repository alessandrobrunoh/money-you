//! Money You HTTP API.
//!
//! Layout:
//! - [`app`] builds the router and the middleware stack;
//! - [`auth`] handles identity (passwords, access tokens, device sessions) and the [`auth::AuthUser`] extractor;
//! - [`authz`] answers "may this person do this on this account?" (household tenant + per-account grants);
//! - [`domain`] holds pure business rules shared by several modules (valuation, allocation, adherence, months);
//! - [`routes`] has one module per bounded context;
//! - [`seed`] inserts the demo household from the mockups;
//! - [`jobs`] runs periodic background work; [`prices`] feeds quotes; [`mail`] sends email through an outbox.

pub mod app;
pub mod audit;
pub mod auth;
pub mod authz;
pub mod config;
pub mod domain;
pub mod error;
pub mod extract;
pub mod jobs;
pub mod mail;
pub mod openapi;
pub mod prices;
pub mod routes;
pub mod seed;
pub mod state;
