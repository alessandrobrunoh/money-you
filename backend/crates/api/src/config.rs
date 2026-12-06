//! Runtime configuration, read from environment variables (and `.env` in development).

use std::{net::SocketAddr, time::Duration};

use anyhow::{Context, Result};

#[derive(Clone, Debug)]
pub struct Config {
    /// Address the HTTP server binds to (`APP_ADDR`, default `127.0.0.1:8080`).
    pub addr: SocketAddr,
    /// PostgreSQL connection string (`DATABASE_URL`).
    pub database_url: String,
    /// Secret used to sign access tokens (`JWT_SECRET`, at least 32 bytes).
    pub jwt_secret: String,
    /// Access token lifetime (`ACCESS_TOKEN_TTL_MINUTES`, default 15).
    pub access_token_ttl: Duration,
    /// Refresh token / session lifetime (`REFRESH_TOKEN_TTL_DAYS`, default 30).
    pub refresh_token_ttl: Duration,
    /// Allowed browser origins for CORS (`CORS_ORIGINS`, comma separated, default the Angular dev server).
    pub cors_origins: Vec<String>,
    /// Run pending migrations at startup (`RUN_MIGRATIONS`, default true).
    pub run_migrations: bool,
    /// Insert the demo household from the mockups when the database is empty (`SEED_DEMO`, default false).
    pub seed_demo: bool,
    /// Public URL of the web app, used in links sent by email (`PUBLIC_APP_URL`, default the Angular dev server).
    pub public_app_url: String,
    /// Run the background scheduler in this process (`JOBS_ENABLED`, default true).
    pub jobs_enabled: bool,
    /// Where quotes come from (`PRICE_PROVIDER`): `none` (default), `demo` (deterministic walk),
    /// `live` (CoinGecko for crypto, Yahoo for listed securities), or a single provider: `coingecko` / `yahoo`.
    pub price_provider: String,
    /// The agent's reasoning engine (`AI_PROVIDER`): `mock` (default) or `anthropic`.
    pub ai_provider: String,
    /// API key for the `anthropic` provider (`ANTHROPIC_API_KEY`).
    pub anthropic_api_key: Option<String>,
    /// Model id for the `anthropic` provider (`AI_MODEL`).
    pub ai_model: String,
    /// SMTP server for outgoing email, e.g. `smtps://user:pass@smtp.example.com` (`SMTP_URL`). Unset: emails are
    /// only logged and kept in `outbox_emails`.
    pub smtp_url: Option<String>,
    /// Sender address (`MAIL_FROM`).
    pub mail_from: String,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let addr = env_or("APP_ADDR", "127.0.0.1:8080").parse().context("APP_ADDR must be host:port")?;
        let database_url = std::env::var("DATABASE_URL").context("DATABASE_URL is required")?;
        let jwt_secret = std::env::var("JWT_SECRET").context("JWT_SECRET is required")?;
        anyhow::ensure!(jwt_secret.len() >= 32, "JWT_SECRET must be at least 32 bytes");

        Ok(Self {
            addr,
            database_url,
            jwt_secret,
            access_token_ttl: Duration::from_secs(60 * parse_or("ACCESS_TOKEN_TTL_MINUTES", 15)?),
            refresh_token_ttl: Duration::from_secs(86_400 * parse_or("REFRESH_TOKEN_TTL_DAYS", 30)?),
            cors_origins: env_or("CORS_ORIGINS", "http://localhost:4200")
                .split(',')
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .collect(),
            run_migrations: parse_or("RUN_MIGRATIONS", true)?,
            seed_demo: parse_or("SEED_DEMO", false)?,
            public_app_url: env_or("PUBLIC_APP_URL", "http://localhost:4200").trim_end_matches('/').to_owned(),
            jobs_enabled: parse_or("JOBS_ENABLED", true)?,
            price_provider: env_or("PRICE_PROVIDER", "none"),
            ai_provider: env_or("AI_PROVIDER", "mock"),
            anthropic_api_key: std::env::var("ANTHROPIC_API_KEY").ok().filter(|k| !k.is_empty()),
            ai_model: env_or("AI_MODEL", "claude-sonnet-5-5"),
            smtp_url: std::env::var("SMTP_URL").ok().filter(|u| !u.is_empty()),
            mail_from: env_or("MAIL_FROM", "Money You <no-reply@money-you.app>"),
        })
    }

    /// A configuration for tests: no jobs, no external providers, emails only logged.
    pub fn for_tests(database_url: impl Into<String>) -> Self {
        Self {
            addr: "127.0.0.1:0".parse().expect("valid address"),
            database_url: database_url.into(),
            jwt_secret: "test-secret-test-secret-test-secret!".into(),
            access_token_ttl: Duration::from_secs(900),
            refresh_token_ttl: Duration::from_secs(86_400),
            cors_origins: vec!["http://localhost:4200".into()],
            run_migrations: false,
            seed_demo: false,
            public_app_url: "http://localhost:4200".into(),
            jobs_enabled: false,
            price_provider: "none".into(),
            ai_provider: "mock".into(),
            anthropic_api_key: None,
            ai_model: "claude-sonnet-5-5".into(),
            smtp_url: None,
            mail_from: "Money You <no-reply@money-you.app>".into(),
        }
    }
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_owned())
}

fn parse_or<T: std::str::FromStr>(key: &str, default: T) -> Result<T>
where
    T::Err: std::fmt::Display,
{
    match std::env::var(key) {
        Ok(v) => v.parse().map_err(|e| anyhow::anyhow!("{key}: {e}")),
        Err(_) => Ok(default),
    }
}
