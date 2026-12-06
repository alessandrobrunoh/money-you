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
}

impl Config {
    pub fn from_env() -> Result<Self> {
        let addr = env_or("APP_ADDR", "127.0.0.1:8080")
            .parse()
            .context("APP_ADDR must be host:port")?;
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
        })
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
