use anyhow::Context;
use api::{app, config::Config, seed, state::AppState};
use migration::{Migrator, MigratorTrait};
use sea_orm::{ConnectOptions, Database};
use tracing_subscriber::{EnvFilter, layer::SubscriberExt, util::SubscriberInitExt};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    tracing_subscriber::registry()
        .with(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,api=debug,sea_orm=warn,sqlx=warn".into()))
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = Config::from_env()?;
    if config.ai_provider == "openai" && !config.ai_is_priced() {
        tracing::warn!(
            "AI_PRICE_INPUT_PER_MTOK and AI_PRICE_OUTPUT_PER_MTOK are 0: AI calls are recorded at no cost, so the \
             monthly AI budget never stops them. Set the provider's prices to enforce it."
        );
    }

    let mut options = ConnectOptions::new(&config.database_url);
    options.max_connections(20).sqlx_logging(false);
    let db = Database::connect(options).await.context("connecting to PostgreSQL")?;

    if config.run_migrations {
        Migrator::up(&db, None).await.context("running migrations")?;
    }
    if config.seed_demo {
        // With live feeds, never reset quotes back to the seed's mockup prices.
        let overwrite_quotes = config.price_provider != "live";
        seed::seed_demo_if_empty_with(&db, overwrite_quotes).await.context("seeding demo data")?;
    }

    let addr = config.addr;
    let jobs_enabled = config.jobs_enabled;
    let state = AppState::new(db, config);
    if jobs_enabled {
        api::jobs::spawn(state.clone());
    }
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!("Money You API listening on http://{addr}");
    // Connect info lets the auth rate limiter see the client address when no proxy sets X-Forwarded-For.
    let service = app::router(state).into_make_service_with_connect_info::<std::net::SocketAddr>();
    axum::serve(listener, service).with_graceful_shutdown(shutdown_signal()).await?;
    Ok(())
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("shutting down");
}
