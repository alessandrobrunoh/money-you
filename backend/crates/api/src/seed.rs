//! Demo data: the household from the mockups, inserted only into an empty database (`SEED_DEMO=true`).

use sea_orm::DatabaseConnection;

pub async fn seed_demo_if_empty(_db: &DatabaseConnection) -> anyhow::Result<()> {
    Ok(())
}
