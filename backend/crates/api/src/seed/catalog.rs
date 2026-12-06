//! Global catalog: platforms (3.1/3.2), instruments (3.5), quotes and price bars.

use std::collections::HashMap;

use entity::{instruments, platforms, price_bars, quotes};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, Set,
    sea_query::OnConflict,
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

pub async fn seed(db: &impl ConnectionTrait) -> anyhow::Result<Catalog> {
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
        upsert_prices(db, id, spec, &prices).await?;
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
    };
    platforms::Entity::insert(model)
        .on_conflict(
            OnConflict::column(platforms::Column::Slug)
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
    // `save` would UPDATE because the primary key is set, so pick the statement explicitly.
    let saved = if is_new { model.insert(db).await? } else { model.update(db).await? };
    Ok(saved.id)
}

async fn upsert_prices(
    db: &impl ConnectionTrait,
    instrument_id: Uuid,
    spec: &InstrumentSpec,
    prices: &PriceBook,
) -> anyhow::Result<()> {
    let as_of = if spec.trades_every_day() { at(TODAY, 10, 0) } else { at(market::last_trading_day(spec), 17, 35) };
    quotes::Entity::insert(quotes::ActiveModel {
        instrument_id: Set(instrument_id),
        price: Set(spec.quote),
        change_pct_day: Set(spec.day_change_pct),
        as_of: Set(as_of),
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
