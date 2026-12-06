//! CoinGecko `simple/price`: one request for every coin, prices directly in EUR.
//!
//! `GET https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=eur&include_24hr_change=true`
//! answers `{"bitcoin": {"eur": 91500.0, "eur_24h_change": -1.24, "last_updated_at": 1796544000}, ...}`. Coins it
//! does not know are simply missing from the object. The "daily" change is CoinGecko's rolling 24 hours.

use std::collections::{BTreeSet, HashMap};

use anyhow::Context;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::Deserialize;

use super::{BoxFuture, PriceProvider, PriceQuote, PriceTarget, QuoteResults, decimal};

const SOURCE: &str = "coingecko";
const BASE_URL: &str = "https://api.coingecko.com/api/v3/simple/price";

pub struct CoinGeckoProvider {
    client: reqwest::Client,
}

impl CoinGeckoProvider {
    pub fn new(client: reqwest::Client) -> Self {
        Self { client }
    }

    async fn request(&self, ids: &[&str]) -> anyhow::Result<SimplePrice> {
        let response = self
            .client
            .get(BASE_URL)
            .query(&[
                ("ids", ids.join(",").as_str()),
                ("vs_currencies", "eur"),
                ("include_24hr_change", "true"),
                ("include_last_updated_at", "true"),
            ])
            .send()
            .await
            .context("CoinGecko request")?
            .error_for_status()
            .context("CoinGecko status")?;
        parse(&response.text().await.context("CoinGecko response")?)
    }
}

/// The `simple/price` body: coin id → prices.
pub type SimplePrice = HashMap<String, CoinPrice>;

#[derive(Debug, Deserialize)]
pub struct CoinPrice {
    pub eur: Option<f64>,
    pub eur_24h_change: Option<f64>,
    pub last_updated_at: Option<i64>,
}

/// Parse a `simple/price` body (exposed for fixtures).
pub fn parse(body: &str) -> anyhow::Result<SimplePrice> {
    serde_json::from_str(body).context("parsing CoinGecko simple/price")
}

/// The EUR quote of one coin from a parsed body.
pub fn quote_for(prices: &SimplePrice, coin_id: &str, now: DateTime<Utc>) -> anyhow::Result<PriceQuote> {
    let coin = prices.get(coin_id).ok_or_else(|| anyhow::anyhow!("CoinGecko does not know {coin_id:?}"))?;
    let price = decimal(coin.eur.ok_or_else(|| anyhow::anyhow!("no EUR price for {coin_id:?}"))?)?;
    let change = coin.eur_24h_change.map(decimal).transpose()?.unwrap_or(Decimal::ZERO);
    let as_of = coin.last_updated_at.and_then(|t| DateTime::from_timestamp(t, 0)).unwrap_or(now);
    Ok(PriceQuote { price, change_pct_day: change, as_of })
}

impl PriceProvider for CoinGeckoProvider {
    fn name(&self) -> &'static str {
        SOURCE
    }

    fn handles(&self, target: &PriceTarget) -> bool {
        target.source_id(SOURCE).is_some()
    }

    fn fetch<'a>(&'a self, targets: &'a [PriceTarget]) -> BoxFuture<'a, QuoteResults> {
        Box::pin(async move {
            let ids: Vec<&str> =
                targets.iter().filter_map(|t| t.source_id(SOURCE)).collect::<BTreeSet<_>>().into_iter().collect();
            let now = Utc::now();
            match self.request(&ids).await {
                Ok(prices) => targets
                    .iter()
                    .map(|t| {
                        let id = t.source_id(SOURCE).unwrap_or_default();
                        (t.instrument_id, quote_for(&prices, id, now))
                    })
                    .collect(),
                Err(e) => {
                    let message = format!("{e:#}");
                    targets.iter().map(|t| (t.instrument_id, Err(anyhow::anyhow!(message.clone())))).collect()
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    const FIXTURE: &str = include_str!("fixtures/coingecko_simple_price.json");

    #[test]
    fn parses_prices_changes_and_timestamps() {
        let prices = parse(FIXTURE).unwrap();
        let now = Utc::now();
        let btc = quote_for(&prices, "bitcoin", now).unwrap();
        assert_eq!(btc.price.round_dp(2), dec!(91512.34));
        assert_eq!(btc.change_pct_day.round_dp(4), dec!(-1.2402));
        assert_eq!(btc.as_of, DateTime::from_timestamp(1_796_560_000, 0).unwrap());
        let usdc = quote_for(&prices, "usd-coin", now).unwrap();
        assert_eq!(usdc.price.round_dp(4), dec!(0.8601));
        // A null change counts as no change; a missing timestamp falls back to now.
        assert_eq!(usdc.change_pct_day, Decimal::ZERO);
        assert_eq!(usdc.as_of, now);
    }

    #[test]
    fn unknown_coins_and_missing_prices_are_errors() {
        let prices = parse(FIXTURE).unwrap();
        assert!(quote_for(&prices, "dogecoin", Utc::now()).is_err());
        assert!(quote_for(&prices, "delisted-coin", Utc::now()).is_err());
        assert!(parse("<html>rate limited</html>").is_err());
        assert!(parse("{}").unwrap().is_empty());
    }
}
