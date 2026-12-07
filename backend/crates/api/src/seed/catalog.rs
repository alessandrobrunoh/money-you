//! Global catalog: standard platforms (3.1/3.2), instruments (3.5) with their live price source, quotes and price bars.
//!
//! Quotes and bars are demo data: they are written for instruments that have none, and refreshed only while no
//! price feed has written something newer (see [`should_write_prices`]), so restarting with `SEED_DEMO=true` does
//! not undo what `crate::prices` fetched.

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use entity::{instruments, platforms, price_bars, quotes};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, Set,
    sea_query::{Expr, ExprTrait, OnConflict},
};
use uuid::Uuid;

use super::{
    TODAY, at,
    market::{self, InstrumentSpec, PriceBook},
};

/// slug, name, kind, integration methods, initials, colour token (from the 3.2 catalogue and 3.3 legend).
const PLATFORMS: &[(&str, &str, &str, &[&str], &str, &str)] = &[
    ("kraken", "Kraken", "exchange", &["api_key", "csv"], "K", "tertiary"),
    ("revolut", "Revolut", "bank", &["psd2", "csv"], "R", "inverse"),
    ("trade-republic", "Trade Republic", "broker", &["csv", "screenshot_ai", "manual"], "T", "primary"),
    ("scalable", "Scalable Capital", "broker", &["csv", "manual"], "S", "primary"),
    ("directa", "Directa", "broker", &["csv", "manual"], "D", "primary"),
    ("fineco", "Fineco", "broker", &["psd2", "csv", "manual"], "F", "primary"),
    ("ibkr", "Interactive Brokers", "broker", &["api_key", "csv"], "I", "primary"),
    ("degiro", "DEGIRO", "broker", &["csv", "manual"], "d", "primary"),
    ("binance", "Binance", "exchange", &["api_key", "csv"], "B", "warning"),
    ("coinbase", "Coinbase", "exchange", &["api_key", "csv"], "C", "warning"),
    ("ledger", "Ledger · cold wallet", "wallet", &["wallet"], "L", "warning"),
    ("intesa", "Intesa Sanpaolo", "bank", &["psd2", "csv"], "I", "secondary"),
    ("illimity", "Illimity", "bank", &["psd2", "manual"], "I", "secondary"),
    ("n26", "N26", "bank", &["psd2"], "N", "secondary"),
    ("fondo-pensione", "Fondo pensione", "pension", &["manual"], "P", "secondary"),
];

/// Ids of the catalog rows plus the generated price history, for the demo seed.
pub struct Catalog {
    pub platforms: HashMap<&'static str, Uuid>,
    pub instruments: HashMap<&'static str, Uuid>,
    pub prices: PriceBook,
}

impl Catalog {
    pub fn platform(&self, slug: &str) -> anyhow::Result<Uuid> {
        self.platforms.get(slug).copied().ok_or_else(|| anyhow::anyhow!("unknown platform {slug}"))
    }

    pub fn instrument(&self, ticker: &str) -> anyhow::Result<Uuid> {
        self.instruments.get(ticker).copied().ok_or_else(|| anyhow::anyhow!("unknown instrument {ticker}"))
    }
}

/// Upsert platforms and instruments, and the seed's quotes and bars where allowed (see [`should_write_prices`]).
pub async fn seed(db: &impl ConnectionTrait, overwrite_quotes: bool) -> anyhow::Result<Catalog> {
    let mut platform_ids = HashMap::new();
    for (slug, name, kind, methods, initials, color) in PLATFORMS {
        let id = upsert_platform(db, slug, name, kind, methods, initials, color).await?;
        platform_ids.insert(*slug, id);
    }

    let specs = market::instruments();
    let prices = PriceBook::generate(&specs);
    let mut instrument_ids = HashMap::new();
    for spec in &specs {
        let id = upsert_instrument(db, spec).await?;
        instrument_ids.insert(spec.ticker, id);
        let existing = quotes::Entity::find_by_id(id).one(db).await?;
        if should_write_prices(existing.as_ref(), seed_as_of(spec), overwrite_quotes) {
            upsert_prices(db, id, spec, &prices).await?;
        }
    }
    Ok(Catalog { platforms: platform_ids, instruments: instrument_ids, prices })
}

async fn upsert_platform(
    db: &impl ConnectionTrait,
    slug: &str,
    name: &str,
    kind: &str,
    methods: &[&str],
    initials: &str,
    color: &str,
) -> anyhow::Result<Uuid> {
    let model = platforms::ActiveModel {
        id: Set(Uuid::now_v7()),
        slug: Set(slug.into()),
        name: Set(name.into()),
        kind: Set(kind.into()),
        integration_methods: Set(methods.iter().map(|m| (*m).to_owned()).collect()),
        initials: Set(initials.into()),
        color: Set(color.into()),
        household_id: Set(None),
    };
    // Standard platforms only (no household): the conflict target is the partial unique index on their slug.
    platforms::Entity::insert(model)
        .on_conflict(
            OnConflict::column(platforms::Column::Slug)
                .target_and_where(Expr::col(platforms::Column::HouseholdId).is_null())
                .update_columns([
                    platforms::Column::Name,
                    platforms::Column::Kind,
                    platforms::Column::IntegrationMethods,
                    platforms::Column::Initials,
                    platforms::Column::Color,
                ])
                .to_owned(),
        )
        .exec_without_returning(db)
        .await?;
    platforms::Entity::find()
        .filter(platforms::Column::Slug.eq(slug))
        .filter(platforms::Column::HouseholdId.is_null())
        .one(db)
        .await?
        .map(|p| p.id)
        .ok_or_else(|| anyhow::anyhow!("platform {slug} missing after upsert"))
}

/// Match by ISIN, or by ticker for instruments without one (crypto); update in place or insert.
async fn upsert_instrument(db: &impl ConnectionTrait, spec: &InstrumentSpec) -> anyhow::Result<Uuid> {
    let existing = match spec.isin {
        Some(isin) => instruments::Entity::find().filter(instruments::Column::Isin.eq(isin)).one(db).await?,
        None => {
            instruments::Entity::find()
                .filter(instruments::Column::Ticker.eq(spec.ticker))
                .filter(instruments::Column::Isin.is_null())
                .filter(instruments::Column::Kind.eq(spec.kind))
                .one(db)
                .await?
        }
    };
    let is_new = existing.is_none();
    let mut model = match existing {
        Some(m) => m.into_active_model(),
        None => instruments::ActiveModel {
            id: Set(Uuid::now_v7()),
            created_at: Set(at(market::WALK_START, 9, 0)),
            ..Default::default()
        },
    };
    model.name = Set(spec.name.into());
    model.isin = Set(spec.isin.map(Into::into));
    model.ticker = Set(spec.ticker.into());
    model.kind = Set(spec.kind.into());
    model.currency = Set(spec.currency.into());
    model.ter_pct = Set(spec.ter_pct);
    model.distribution = Set(spec.distribution.map(Into::into));
    model.default_category = Set(spec.category.map(Into::into));
    model.tax_regime = Set(spec.tax_regime.into());
    model.price_source = Set(spec.price_source.map(|(source, _)| source.into()));
    model.price_source_id = Set(spec.price_source.map(|(_, id)| id.into()));
    // `save` would UPDATE because the primary key is set, so pick the statement explicitly.
    let saved = if is_new { model.insert(db).await? } else { model.update(db).await? };
    Ok(saved.id)
}

/// When the seed's quote is dated.
fn seed_as_of(spec: &InstrumentSpec) -> DateTime<FixedOffset> {
    if spec.trades_every_day() { at(TODAY, 10, 0) } else { at(market::last_trading_day(spec), 17, 35) }
}

/// Whether to (re)write an instrument's quote and bars. Always when it has no quote yet. Otherwise only with
/// `overwrite_quotes` (the configured price provider is not live) and when the stored quote is not newer than the
/// seed's own: a quote written by a price feed after the seed date is never replaced by demo data.
fn should_write_prices(
    existing: Option<&quotes::Model>,
    seed_as_of: DateTime<FixedOffset>,
    overwrite_quotes: bool,
) -> bool {
    match existing {
        None => true,
        Some(quote) => overwrite_quotes && quote.as_of <= seed_as_of,
    }
}

async fn upsert_prices(
    db: &impl ConnectionTrait,
    instrument_id: Uuid,
    spec: &InstrumentSpec,
    prices: &PriceBook,
) -> anyhow::Result<()> {
    quotes::Entity::insert(quotes::ActiveModel {
        instrument_id: Set(instrument_id),
        price: Set(spec.quote),
        change_pct_day: Set(spec.day_change_pct),
        as_of: Set(seed_as_of(spec)),
    })
    .on_conflict(
        OnConflict::column(quotes::Column::InstrumentId)
            .update_columns([quotes::Column::Price, quotes::Column::ChangePctDay, quotes::Column::AsOf])
            .to_owned(),
    )
    .exec_without_returning(db)
    .await?;

    let bars: Vec<price_bars::ActiveModel> = prices
        .bars(spec)
        .map(|(day, close)| price_bars::ActiveModel {
            instrument_id: Set(instrument_id),
            day: Set(day),
            close: Set(close),
        })
        .collect();
    for chunk in bars.chunks(1000) {
        price_bars::Entity::insert_many(chunk.to_vec())
            .on_conflict(
                OnConflict::columns([price_bars::Column::InstrumentId, price_bars::Column::Day])
                    .update_column(price_bars::Column::Close)
                    .to_owned(),
            )
            .exec_without_returning(db)
            .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use rust_decimal::dec;

    use super::*;

    #[test]
    fn feed_quotes_are_never_replaced_by_demo_data() {
        let seed = at(TODAY, 10, 0);
        let quote =
            |as_of| quotes::Model { instrument_id: Uuid::nil(), price: dec!(1), change_pct_day: dec!(0), as_of };
        // No quote yet: always written.
        assert!(should_write_prices(None, seed, false));
        assert!(should_write_prices(None, seed, true));
        // The seed's own (or an older) quote: refreshed unless a live feed is configured.
        let stale = quote(at(TODAY, 9, 0));
        assert!(should_write_prices(Some(&stale), seed, true));
        assert!(!should_write_prices(Some(&stale), seed, false));
        assert!(should_write_prices(Some(&quote(seed)), seed, true));
        // Written by a feed after the seed: kept.
        let fresh = quote(at(TODAY, 15, 0));
        assert!(!should_write_prices(Some(&fresh), seed, true));
        assert!(!should_write_prices(Some(&fresh), seed, false));
    }
}
