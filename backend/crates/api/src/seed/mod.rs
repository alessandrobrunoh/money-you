//! Demo data: the household shown by the Angular mockups (`SEED_DEMO=true`).
//!
//! - [`seed_catalog`] upserts the global catalog: platforms, instruments, quotes and ~400 days of daily bars generated
//!   by a deterministic random walk that ends at the quote ([`market`]).
//! - [`seed_demo_if_empty`] adds the demo family (Papà, Mamma, Ethan, Carol) with accounts, portfolio, plans, budget,
//!   goals and agent history, once: it does nothing when the demo owner's email is already registered.
//!
//! Every derived number (totals, weights, adherence) comes from the inserted rows, so where the mockups contradict
//! each other the data follows decisions D1–D10 of `docs/04-modello-dominio.md`. The demo calendar is frozen at
//! [`TODAY`] (Sunday 6 December 2026) so the data is the same on every run.

// The seed is mostly literal tables (tuples of labels, amounts and dates) and row builders with many columns.
#![allow(clippy::type_complexity, clippy::too_many_arguments)]

mod catalog;
mod demo;
mod ledger;
mod market;
mod rng;

use chrono::{DateTime, FixedOffset, NaiveDate, TimeZone};
use entity::users;
use sea_orm::{ColumnTrait, ConnectionTrait, DatabaseConnection, EntityTrait, QueryFilter, TransactionTrait};

pub use demo::{DEMO_PASSWORD, MAMMA_EMAIL, OWNER_EMAIL};

/// The demo's "today". Quotes, bars, runs, budgets and reports are anchored here.
pub const TODAY: NaiveDate = date(2026, 12, 6);

/// Upsert platforms, instruments, quotes and daily price bars. Idempotent: running it again rewrites the same rows,
/// except quotes a price feed updated after the seed date. Same as `seed_catalog_with(db, true)`.
pub async fn seed_catalog(db: &DatabaseConnection) -> anyhow::Result<()> {
    seed_catalog_with(db, true).await
}

/// Upsert platforms and instruments; write the seed's quotes and bars for instruments without a quote, and, with
/// `overwrite_quotes` (pass `false` when `PRICE_PROVIDER=live`), also refresh quotes not newer than the seed's.
pub async fn seed_catalog_with(db: &DatabaseConnection, overwrite_quotes: bool) -> anyhow::Result<()> {
    let txn = db.begin().await?;
    catalog::seed(&txn, overwrite_quotes).await?;
    txn.commit().await?;
    Ok(())
}

/// Seed the catalog, then the demo household unless the demo owner already exists. One transaction.
pub async fn seed_demo_if_empty(db: &DatabaseConnection) -> anyhow::Result<()> {
    seed_demo_if_empty_with(db, true).await
}

/// [`seed_demo_if_empty`] with the catalog's `overwrite_quotes` (see [`seed_catalog_with`]).
pub async fn seed_demo_if_empty_with(db: &DatabaseConnection, overwrite_quotes: bool) -> anyhow::Result<()> {
    let txn = db.begin().await?;
    let catalog = catalog::seed(&txn, overwrite_quotes).await?;
    if demo_owner_exists(&txn).await? {
        tracing::info!("demo household already present, skipping");
    } else {
        demo::insert(&txn, &catalog).await?;
        tracing::info!(email = OWNER_EMAIL, "demo household inserted");
    }
    txn.commit().await?;
    Ok(())
}

/// Emails are stored lower-cased (registration normalises them), so an exact match is enough.
async fn demo_owner_exists(db: &impl ConnectionTrait) -> anyhow::Result<bool> {
    Ok(users::Entity::find().filter(users::Column::Email.eq(OWNER_EMAIL)).one(db).await?.is_some())
}

/// `NaiveDate` from literal parts (panics only on an impossible literal, caught by the unit tests).
const fn date(y: i32, m: u32, d: u32) -> NaiveDate {
    match NaiveDate::from_ymd_opt(y, m, d) {
        Some(d) => d,
        None => panic!("invalid date literal"),
    }
}

/// A timestamp in Italian winter time (UTC+1), which is what the mockups show.
fn at(day: NaiveDate, hour: u32, minute: u32) -> DateTime<FixedOffset> {
    let offset = FixedOffset::east_opt(3600).expect("UTC+1 is a valid offset");
    let naive = day.and_hms_opt(hour.min(23), minute.min(59), 0).unwrap_or_default();
    offset.from_utc_datetime(&(naive - chrono::Duration::hours(1)))
}
