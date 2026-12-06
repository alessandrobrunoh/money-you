//! Price feeds: providers that update `quotes` and `price_bars` (`PRICE_PROVIDER`).
//!
//! Every price stored by the app is in EUR. The `quotes` job ([`refresh_quotes`], scheduled by [`crate::jobs`])
//! asks the configured providers for the latest price of each instrument they handle, then upserts the instrument's
//! row in `quotes` (price, daily change, `as_of`) and the close of that day in `price_bars` (the day is taken in
//! Europe/Rome, the app's calendar).
//!
//! | `PRICE_PROVIDER` | Providers | Instruments touched |
//! |---|---|---|
//! | `none` (default) | — | none: quotes only change through the seed or manual edits |
//! | `demo` | [`DemoProvider`] | every instrument with a previous close; a deterministic small move per day |
//! | `live` | [`CoinGeckoProvider`] + [`YahooProvider`] | instruments whose `price_source` is `coingecko` / `yahoo` |
//! | `coingecko`, `yahoo` | only that live provider | as above, for that source only |
//!
//! With a live feed, `instruments.price_source_id` is the provider's symbol: the CoinGecko coin id (`bitcoin`) or
//! the Yahoo Finance symbol on the listing exchange (`VWCE.DE`, `SWDA.MI`, `NVDA`). Instruments without a source
//! keep their last quote. A failure on one instrument (unknown symbol, HTTP error) is logged and does not stop the
//! others.
//!
//! To add a provider, implement [`PriceProvider`] (decide which instruments it [`handles`](PriceProvider::handles)
//! and return one result per target from [`fetch`](PriceProvider::fetch)), then add it to [`providers_for`].

pub mod coingecko;
pub mod demo;
pub mod yahoo;

use std::{collections::HashMap, future::Future, pin::Pin, time::Duration};

use anyhow::Context;
use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Europe::Rome;
use entity::{instruments, price_bars, quotes};
use rust_decimal::{Decimal, prelude::FromPrimitive};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseBackend, EntityTrait, FromQueryResult, QueryFilter, Set, Statement,
    sea_query::OnConflict,
};
use uuid::Uuid;

pub use coingecko::CoinGeckoProvider;
pub use demo::DemoProvider;
pub use yahoo::YahooProvider;

use crate::state::AppState;

/// A boxed `Send` future, so providers can be used as `dyn PriceProvider`.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// One result per requested instrument: errors are per instrument, never for the whole batch.
pub type QuoteResults = Vec<(Uuid, anyhow::Result<PriceQuote>)>;

/// What a provider needs to know about an instrument to price it.
#[derive(Clone, Debug)]
pub struct PriceTarget {
    pub instrument_id: Uuid,
    pub ticker: String,
    /// `etf`, `etc`, `stock`, `crypto`, `bond`, `fund`, `cash`.
    pub kind: String,
    pub price_source: Option<String>,
    pub price_source_id: Option<String>,
    /// The last close in EUR before today (the latest `price_bars` row before today, else the current quote).
    pub last_close: Option<Decimal>,
}

impl PriceTarget {
    fn source_id(&self, source: &str) -> Option<&str> {
        match (self.price_source.as_deref(), self.price_source_id.as_deref()) {
            (Some(s), Some(id)) if s == source && !id.trim().is_empty() => Some(id.trim()),
            _ => None,
        }
    }
}

/// A latest price, already converted to EUR.
#[derive(Clone, Debug, PartialEq)]
pub struct PriceQuote {
    pub price: Decimal,
    /// Change since the previous close, percent.
    pub change_pct_day: Decimal,
    pub as_of: DateTime<Utc>,
}

/// A source of latest prices.
pub trait PriceProvider: Send + Sync {
    /// Short name for logs (`demo`, `coingecko`, `yahoo`).
    fn name(&self) -> &'static str;

    /// Whether this provider prices the instrument; the others are left untouched.
    fn handles(&self, target: &PriceTarget) -> bool;

    /// Latest prices for `targets` (all handled by this provider).
    fn fetch<'a>(&'a self, targets: &'a [PriceTarget]) -> BoxFuture<'a, QuoteResults>;
}

/// Refresh the latest quotes from the configured provider; returns how many instruments were updated.
pub async fn refresh_quotes(state: &AppState) -> anyhow::Result<usize> {
    let now = Utc::now();
    let providers = providers_for(&state.config.price_provider, now)?;
    if providers.is_empty() {
        return Ok(0);
    }
    let targets = load_targets(&state.db, None, rome_day(now)).await?;
    refresh_with(&state.db, &providers, targets).await
}

/// The providers selected by `PRICE_PROVIDER` (see the module docs). `none` or empty: no providers.
pub fn providers_for(setting: &str, now: DateTime<Utc>) -> anyhow::Result<Vec<Box<dyn PriceProvider>>> {
    let providers: Vec<Box<dyn PriceProvider>> = match setting.trim().to_ascii_lowercase().as_str() {
        "" | "none" => Vec::new(),
        "demo" => vec![Box::new(DemoProvider::new(now))],
        "live" => vec![Box::new(CoinGeckoProvider::new(http_client()?)), Box::new(YahooProvider::new(http_client()?))],
        "coingecko" => vec![Box::new(CoinGeckoProvider::new(http_client()?))],
        "yahoo" => vec![Box::new(YahooProvider::new(http_client()?))],
        other => anyhow::bail!("unknown PRICE_PROVIDER {other:?} (expected none, demo or live)"),
    };
    Ok(providers)
}

/// The HTTP client shared by the live providers: short timeouts, identified as `money-you`.
pub fn http_client() -> anyhow::Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("money-you")
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .build()
        .context("building the HTTP client")
}

/// Instruments to price, with their last close before `today`. `only`: restrict to these ids.
pub async fn load_targets(
    db: &impl ConnectionTrait,
    only: Option<&[Uuid]>,
    today: NaiveDate,
) -> anyhow::Result<Vec<PriceTarget>> {
    let mut query = instruments::Entity::find().filter(instruments::Column::Kind.ne("cash"));
    if let Some(ids) = only {
        query = query.filter(instruments::Column::Id.is_in(ids.to_vec()));
    }
    let instruments = query.all(db).await?;
    if instruments.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = instruments.iter().map(|i| i.id).collect();

    #[derive(FromQueryResult)]
    struct LastClose {
        instrument_id: Uuid,
        close: Decimal,
    }
    let placeholders: Vec<String> = (2..ids.len() + 2).map(|n| format!("${n}")).collect();
    let mut values: Vec<sea_orm::Value> = vec![today.into()];
    values.extend(ids.iter().map(|id| (*id).into()));
    let closes: HashMap<Uuid, Decimal> = LastClose::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        format!(
            "SELECT DISTINCT ON (instrument_id) instrument_id, close FROM price_bars \
             WHERE day < $1 AND instrument_id IN ({}) ORDER BY instrument_id, day DESC",
            placeholders.join(", ")
        ),
        values,
    ))
    .all(db)
    .await?
    .into_iter()
    .map(|c| (c.instrument_id, c.close))
    .collect();
    let quoted: HashMap<Uuid, Decimal> = quotes::Entity::find()
        .filter(quotes::Column::InstrumentId.is_in(ids))
        .all(db)
        .await?
        .into_iter()
        .map(|q| (q.instrument_id, q.price))
        .collect();

    Ok(instruments
        .into_iter()
        .map(|i| PriceTarget {
            last_close: closes.get(&i.id).or_else(|| quoted.get(&i.id)).copied(),
            instrument_id: i.id,
            ticker: i.ticker,
            kind: i.kind,
            price_source: i.price_source,
            price_source_id: i.price_source_id,
        })
        .collect())
}

/// Ask each provider, in order, for the targets it handles (first match wins) and store the results. Returns how
/// many instruments were updated; failures are logged per instrument.
pub async fn refresh_with(
    db: &impl ConnectionTrait,
    providers: &[Box<dyn PriceProvider>],
    targets: Vec<PriceTarget>,
) -> anyhow::Result<usize> {
    let mut remaining = targets;
    let mut updated = 0;
    for provider in providers {
        let (mine, rest): (Vec<_>, Vec<_>) = remaining.into_iter().partition(|t| provider.handles(t));
        remaining = rest;
        if mine.is_empty() {
            continue;
        }
        let tickers: HashMap<Uuid, &str> = mine.iter().map(|t| (t.instrument_id, t.ticker.as_str())).collect();
        for (instrument_id, result) in provider.fetch(&mine).await {
            let ticker = tickers.get(&instrument_id).copied().unwrap_or("?");
            match result {
                Ok(quote) => match store_quote(db, instrument_id, &quote).await {
                    Ok(()) => updated += 1,
                    Err(e) => tracing::warn!(provider = provider.name(), ticker, error = %e, "storing quote failed"),
                },
                Err(e) => tracing::warn!(provider = provider.name(), ticker, error = %e, "price unavailable"),
            }
        }
    }
    Ok(updated)
}

/// Upsert the latest quote and the close of its day.
pub async fn store_quote(db: &impl ConnectionTrait, instrument_id: Uuid, quote: &PriceQuote) -> anyhow::Result<()> {
    anyhow::ensure!(quote.price > Decimal::ZERO, "non-positive price {}", quote.price);
    let price = quote.price.round_dp(4);
    // numeric(7, 4): a daily move beyond ±999% is bad data, not a market.
    let change = quote.change_pct_day.round_dp(4).clamp(Decimal::new(-9_999_999, 4), Decimal::new(9_999_999, 4));
    quotes::Entity::insert(quotes::ActiveModel {
        instrument_id: Set(instrument_id),
        price: Set(price),
        change_pct_day: Set(change),
        as_of: Set(quote.as_of.into()),
    })
    .on_conflict(
        OnConflict::column(quotes::Column::InstrumentId)
            .update_columns([quotes::Column::Price, quotes::Column::ChangePctDay, quotes::Column::AsOf])
            .to_owned(),
    )
    .exec_without_returning(db)
    .await?;
    price_bars::Entity::insert(price_bars::ActiveModel {
        instrument_id: Set(instrument_id),
        day: Set(rome_day(quote.as_of)),
        close: Set(price),
    })
    .on_conflict(
        OnConflict::columns([price_bars::Column::InstrumentId, price_bars::Column::Day])
            .update_column(price_bars::Column::Close)
            .to_owned(),
    )
    .exec_without_returning(db)
    .await?;
    Ok(())
}

/// The calendar day of an instant in Europe/Rome.
pub fn rome_day(at: DateTime<Utc>) -> NaiveDate {
    at.with_timezone(&Rome).date_naive()
}

/// `f64` from a provider's JSON to `Decimal` (rejects NaN and infinities).
fn decimal(value: f64) -> anyhow::Result<Decimal> {
    Decimal::from_f64(value).filter(|_| value.is_finite()).ok_or_else(|| anyhow::anyhow!("invalid number {value}"))
}

/// Percent change from `previous` to `current`.
fn change_pct(current: Decimal, previous: Decimal) -> Decimal {
    if previous.is_zero() {
        return Decimal::ZERO;
    }
    ((current / previous - Decimal::ONE) * Decimal::ONE_HUNDRED).round_dp(4)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    #[test]
    fn provider_selection_follows_the_setting() {
        let now = Utc::now();
        let names = |s: &str| providers_for(s, now).unwrap().iter().map(|p| p.name()).collect::<Vec<_>>();
        assert!(names("none").is_empty());
        assert!(names("").is_empty());
        assert_eq!(names("demo"), ["demo"]);
        assert_eq!(names("live"), ["coingecko", "yahoo"]);
        assert_eq!(names("LIVE"), ["coingecko", "yahoo"]);
        assert_eq!(names("yahoo"), ["yahoo"]);
        assert!(providers_for("bloomberg", now).is_err());
    }

    #[test]
    fn change_and_conversion_helpers() {
        assert_eq!(change_pct(dec!(101), dec!(100)), dec!(1));
        assert_eq!(change_pct(dec!(99), dec!(0)), dec!(0));
        assert!(decimal(f64::NAN).is_err());
        assert_eq!(decimal(131.08).unwrap().round_dp(4), dec!(131.08));
    }

    #[test]
    fn days_follow_the_rome_calendar() {
        // 23:30 UTC on 6 December is already 7 December in Rome.
        let late = "2026-12-06T23:30:00Z".parse::<DateTime<Utc>>().unwrap();
        assert_eq!(rome_day(late), NaiveDate::from_ymd_opt(2026, 12, 7).unwrap());
    }
}
