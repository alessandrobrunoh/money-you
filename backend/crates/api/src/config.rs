//! Runtime configuration, read from environment variables (and `.env` in development).

use std::{net::SocketAddr, time::Duration};

use anyhow::{Context, Result};
use rust_decimal::Decimal;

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
    /// The agent's reasoning engine (`AI_PROVIDER`): `mock` (default, nothing leaves the server) or `openai`
    /// (any OpenAI-compatible Chat Completions API).
    pub ai_provider: String,
    /// Base URL of the `openai` provider (`AI_API_URL`), e.g. `https://api.openai.com/v1` or
    /// `http://localhost:11434/v1`; the engine appends `/chat/completions`. Required with `openai`.
    pub ai_api_url: Option<String>,
    /// Bearer key of the `openai` provider (`AI_API_KEY`). Empty for local servers: no `Authorization` header.
    pub ai_api_key: Option<String>,
    /// Model id of the `openai` provider (`AI_MODEL`), e.g. `gpt-4o-mini`. Required with `openai`, no default.
    pub ai_model: Option<String>,
    /// USD per million input tokens (`AI_PRICE_INPUT_PER_MTOK`, default 0). With both prices at 0 calls cost
    /// nothing in the ledger, so the monthly AI budget never stops them.
    pub ai_price_input_per_mtok: Decimal,
    /// USD per million output tokens (`AI_PRICE_OUTPUT_PER_MTOK`, default 0).
    pub ai_price_output_per_mtok: Decimal,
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

        let config = Self {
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
            ai_provider: env_or("AI_PROVIDER", "mock").trim().to_lowercase(),
            ai_api_url: non_empty("AI_API_URL"),
            ai_api_key: non_empty("AI_API_KEY"),
            ai_model: non_empty("AI_MODEL"),
            ai_price_input_per_mtok: price("AI_PRICE_INPUT_PER_MTOK")?,
            ai_price_output_per_mtok: price("AI_PRICE_OUTPUT_PER_MTOK")?,
            smtp_url: std::env::var("SMTP_URL").ok().filter(|u| !u.is_empty()),
            mail_from: env_or("MAIL_FROM", "Money You <no-reply@money-you.app>"),
        };
        config.check_ai()?;
        Ok(config)
    }

    /// The agent's provider settings hold together; called at boot so a bad `.env` fails fast.
    pub fn check_ai(&self) -> Result<()> {
        anyhow::ensure!(
            self.ai_price_input_per_mtok >= Decimal::ZERO && self.ai_price_output_per_mtok >= Decimal::ZERO,
            "AI_PRICE_INPUT_PER_MTOK and AI_PRICE_OUTPUT_PER_MTOK cannot be negative"
        );
        match self.ai_provider.as_str() {
            "mock" => Ok(()),
            "openai" => {
                let url = self.ai_api_url.as_deref().context(
                    "AI_PROVIDER=openai needs AI_API_URL, the base URL of an OpenAI-compatible API \
                     (e.g. https://api.openai.com/v1 or http://localhost:11434/v1)",
                )?;
                anyhow::ensure!(
                    url.starts_with("http://") || url.starts_with("https://"),
                    "AI_API_URL must start with http:// or https://"
                );
                anyhow::ensure!(self.ai_model.is_some(), "AI_PROVIDER=openai needs AI_MODEL (e.g. gpt-4o-mini)");
                Ok(())
            }
            other => anyhow::bail!("AI_PROVIDER must be `mock` or `openai`, not `{other}`"),
        }
    }

    /// At least one AI price is set, so calls count against the monthly AI budget.
    pub fn ai_is_priced(&self) -> bool {
        self.ai_price_input_per_mtok > Decimal::ZERO || self.ai_price_output_per_mtok > Decimal::ZERO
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
            ai_api_url: None,
            ai_api_key: None,
            ai_model: None,
            ai_price_input_per_mtok: Decimal::ZERO,
            ai_price_output_per_mtok: Decimal::ZERO,
            smtp_url: None,
            mail_from: "Money You <no-reply@money-you.app>".into(),
        }
    }
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_owned())
}

fn non_empty(key: &str) -> Option<String> {
    std::env::var(key).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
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

/// A price in USD per million tokens; unset or empty is 0.
fn price(key: &str) -> Result<Decimal> {
    match non_empty(key) {
        Some(v) => v.parse().map_err(|e| anyhow::anyhow!("{key}: {e}")),
        None => Ok(Decimal::ZERO),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_openai_provider_needs_a_url_and_a_model() {
        let mut c = Config::for_tests("postgres://unused");
        assert!(c.check_ai().is_ok(), "mock needs nothing");
        c.ai_provider = "openai".into();
        assert!(c.check_ai().unwrap_err().to_string().contains("AI_API_URL"));
        c.ai_api_url = Some("localhost:11434/v1".into());
        assert!(c.check_ai().unwrap_err().to_string().contains("http://"));
        c.ai_api_url = Some("http://localhost:11434/v1".into());
        assert!(c.check_ai().unwrap_err().to_string().contains("AI_MODEL"));
        c.ai_model = Some("llama3.1".into());
        assert!(c.check_ai().is_ok(), "no key is fine for a local server");
        assert!(!c.ai_is_priced());
        c.ai_price_output_per_mtok = Decimal::ONE;
        assert!(c.ai_is_priced());
        c.ai_price_input_per_mtok = -Decimal::ONE;
        assert!(c.check_ai().is_err());
        c.ai_price_input_per_mtok = Decimal::ZERO;
        c.ai_provider = "anthropic".into();
        assert!(c.check_ai().unwrap_err().to_string().contains("`mock` or `openai`"));
    }
}
