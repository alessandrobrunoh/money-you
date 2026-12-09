//! Database schema, one migration per bounded context (see `docs/04-modello-dominio.md`).
//!
//! The DDL is plain PostgreSQL in `sql/*.up.sql` / `sql/*.down.sql`, so it reads like the schema it is.
//! Conventions: UUID primary keys (`gen_random_uuid()`), `timestamptz`, money as `NUMERIC(18,4)` in EUR,
//! percentages as `NUMERIC(7,4)` in percentage points, enumerations as `TEXT` + `CHECK`.

pub use sea_orm_migration::prelude::*;

macro_rules! sql_migration {
    ($module:ident, $name:literal, $file:literal) => {
        mod $module {
            use sea_orm_migration::prelude::*;

            pub struct Migration;

            impl MigrationName for Migration {
                fn name(&self) -> &str {
                    $name
                }
            }

            #[async_trait::async_trait]
            impl MigrationTrait for Migration {
                async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
                    manager
                        .get_connection()
                        .execute_unprepared(include_str!(concat!("../sql/", $file, ".up.sql")))
                        .await?;
                    Ok(())
                }

                async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
                    manager
                        .get_connection()
                        .execute_unprepared(include_str!(concat!("../sql/", $file, ".down.sql")))
                        .await?;
                    Ok(())
                }
            }
        }
    };
}

sql_migration!(m01_identity, "m20261206_000001_identity", "001_identity");
sql_migration!(m02_household, "m20261206_000002_household", "002_household");
sql_migration!(m03_catalog, "m20261206_000003_catalog", "003_catalog");
sql_migration!(m04_portfolio, "m20261206_000004_portfolio", "004_portfolio");
sql_migration!(m05_plans, "m20261206_000005_plans", "005_plans");
sql_migration!(m06_budget, "m20261206_000006_budget", "006_budget");
sql_migration!(m07_goals, "m20261206_000007_goals", "007_goals");
sql_migration!(m08_agent, "m20261206_000008_agent", "008_agent");
sql_migration!(m09_v1_hardening, "m20261206_000009_v1_hardening", "009_v1_hardening");
sql_migration!(m10_integrity, "m20261206_000010_integrity", "010_integrity");
sql_migration!(m11_custom_platforms, "m20261206_000011_custom_platforms", "011_custom_platforms");
sql_migration!(m12_category_roles, "m20261207_000012_category_roles", "012_category_roles");
sql_migration!(m13_risk_rules, "m20261209_000013_risk_rules", "013_risk_rules");

pub struct Migrator;

#[async_trait::async_trait]
impl MigratorTrait for Migrator {
    fn migrations() -> Vec<Box<dyn MigrationTrait>> {
        vec![
            Box::new(m01_identity::Migration),
            Box::new(m02_household::Migration),
            Box::new(m03_catalog::Migration),
            Box::new(m04_portfolio::Migration),
            Box::new(m05_plans::Migration),
            Box::new(m06_budget::Migration),
            Box::new(m07_goals::Migration),
            Box::new(m08_agent::Migration),
            Box::new(m09_v1_hardening::Migration),
            Box::new(m10_integrity::Migration),
            Box::new(m11_custom_platforms::Migration),
            Box::new(m12_category_roles::Migration),
            Box::new(m13_risk_rules::Migration),
        ]
    }
}
