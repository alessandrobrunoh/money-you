//! Yahoo Finance chart API, for ETFs, ETCs and stocks on their listing exchange (`VWCE.DE`, `SWDA.MI`, `NVDA`).
//!
//! `GET https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?interval=1d&range=5d` returns the symbol's
//! trading currency, the latest price and five daily closes. The previous close is the last daily close before the
//! latest price's (exchange-local) day. Prices not in EUR are converted with the matching FX pair, `EUR{CCY}=X`
//! (`EURUSD=X` is how many USD one euro buys), fetched from the same API; the daily change is computed in EUR, so
//! it includes the currency move. London quotes in pence (`GBp`) are turned into pounds first.

use std::collections::{BTreeSet, HashMap};

use anyhow::Context;
use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde::Deserialize;

use super::{BoxFuture, PriceProvider, PriceQuote, PriceTarget, QuoteResults, change_pct, decimal};

const SOURCE: &str = "yahoo";
const BASE_URL: &str = "https://query1.finance.yahoo.com/v8/finance/chart";

pub struct YahooProvider {
    client: reqwest::Client,
}

impl YahooProvider {
    pub fn new(client: reqwest::Client) -> Self {
        Self { client }
    }

    async fn chart(&self, symbol: &str) -> anyhow::Result<ChartQuote> {
        let response = self
            .client
            .get(format!("{BASE_URL}/{symbol}"))
            .query(&[("interval", "1d"), ("range", "5d")])
            .send()
            .await
            .with_context(|| format!("Yahoo request for {symbol}"))?;
        // Unknown symbols answer 404 with a JSON error body: read it for a useful message.
        let status = response.status();
        let body = response.text().await.with_context(|| format!("Yahoo response for {symbol}"))?;
        match parse(&body) {
            Ok(quote) => Ok(quote),
            Err(e) if !status.is_success() => Err(e.context(format!("Yahoo status {status} for {symbol}"))),
            Err(e) => Err(e),
        }
    }
}

/// The chart body.
#[derive(Debug, Deserialize)]
pub struct ChartResponse {
    pub chart: Chart,
}

#[derive(Debug, Deserialize)]
pub struct Chart {
    pub result: Option<Vec<ChartResult>>,
    pub error: Option<ChartError>,
}

#[derive(Debug, Deserialize)]
pub struct ChartError {
    pub code: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ChartResult {
    pub meta: Meta,
    #[serde(default)]
    pub timestamp: Vec<i64>,
    pub indicators: Option<Indicators>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    pub currency: Option<String>,
    pub symbol: Option<String>,
    pub regular_market_price: Option<f64>,
    pub regular_market_time: Option<i64>,
    pub previous_close: Option<f64>,
    pub chart_previous_close: Option<f64>,
    /// Seconds east of UTC of the exchange.
    #[serde(default)]
    pub gmtoffset: i64,
}

#[derive(Debug, Deserialize)]
pub struct Indicators {
    #[serde(default)]
    pub quote: Vec<IndicatorQuote>,
}

#[derive(Debug, Deserialize)]
pub struct IndicatorQuote {
    #[serde(default)]
    pub close: Vec<Option<f64>>,
}

/// A chart reduced to what a quote needs, in the symbol's own currency.
#[derive(Clone, Debug, PartialEq)]
pub struct ChartQuote {
    /// ISO currency as Yahoo reports it (`EUR`, `USD`, `GBp`).
    pub currency: String,
    pub price: Decimal,
    pub previous_close: Option<Decimal>,
    pub as_of: DateTime<Utc>,
}

/// Parse a chart body (exposed for fixtures).
pub fn parse(body: &str) -> anyhow::Result<ChartQuote> {
    let response: ChartResponse = serde_json::from_str(body).context("parsing Yahoo chart")?;
    if let Some(error) = response.chart.error {
        anyhow::bail!(
            "Yahoo error {}: {}",
            error.code.unwrap_or_default(),
            error.description.unwrap_or_else(|| "no description".into())
        );
    }
    let result = response
        .chart
        .result
        .and_then(|r| r.into_iter().next())
        .ok_or_else(|| anyhow::anyhow!("Yahoo chart without results"))?;
    let meta = &result.meta;
    let symbol = meta.symbol.as_deref().unwrap_or("?");
    let closes: Vec<(i64, f64)> = result
        .indicators
        .as_ref()
        .and_then(|i| i.quote.first())
        .map(|q| {
            result.timestamp.iter().zip(&q.close).filter_map(|(t, c)| c.filter(|c| c.is_finite()).map(|c| (*t, c)))
        })
        .into_iter()
        .flatten()
        .collect();

    let (time, price) = match (meta.regular_market_time, meta.regular_market_price) {
        (Some(t), Some(p)) => (t, p),
        _ => *closes.last().ok_or_else(|| anyhow::anyhow!("no price for {symbol}"))?,
    };
    let local_day =
        |t: i64| -> Option<NaiveDate> { DateTime::from_timestamp(t + meta.gmtoffset, 0).map(|d| d.date_naive()) };
    let market_day = local_day(time);
    let previous = closes
        .iter()
        .rev()
        .find(|(t, _)| local_day(*t) < market_day)
        .map(|(_, c)| *c)
        .or(meta.previous_close)
        .or(meta.chart_previous_close);

    let price = decimal(price)?;
    anyhow::ensure!(price > Decimal::ZERO, "non-positive price for {symbol}");
    Ok(ChartQuote {
        currency: meta.currency.clone().unwrap_or_else(|| "EUR".into()),
        price,
        previous_close: previous.map(decimal).transpose()?,
        as_of: DateTime::from_timestamp(time, 0).ok_or_else(|| anyhow::anyhow!("bad timestamp for {symbol}"))?,
    })
}

/// Pence and other minor units → the ISO currency and the divisor.
fn major_unit(currency: &str) -> (String, Decimal) {
    match currency {
        "GBp" | "GBX" => ("GBP".into(), Decimal::ONE_HUNDRED),
        "ZAc" => ("ZAR".into(), Decimal::ONE_HUNDRED),
        "ILA" => ("ILS".into(), Decimal::ONE_HUNDRED),
        other => (other.to_ascii_uppercase(), Decimal::ONE),
    }
}

/// The Yahoo symbol of the FX pair that converts `currency` (ISO, major unit) into EUR.
pub fn fx_symbol(currency: &str) -> String {
    format!("EUR{currency}=X")
}

/// Convert a chart quote to EUR. `fx` is the `EUR{CCY}=X` chart (units of the currency per euro), required unless
/// the quote is already in EUR.
pub fn to_eur(quote: &ChartQuote, fx: Option<&ChartQuote>) -> anyhow::Result<PriceQuote> {
    let (currency, divisor) = major_unit(&quote.currency);
    let price = quote.price / divisor;
    let previous = quote.previous_close.map(|p| p / divisor);
    let (rate, previous_rate) = if currency == "EUR" {
        (Decimal::ONE, Decimal::ONE)
    } else {
        let fx = fx.ok_or_else(|| anyhow::anyhow!("no EUR{currency} rate"))?;
        anyhow::ensure!(fx.price > Decimal::ZERO, "invalid EUR{currency} rate");
        (fx.price, fx.previous_close.filter(|r| *r > Decimal::ZERO).unwrap_or(fx.price))
    };
    let eur = price / rate;
    let change = previous.map(|p| change_pct(eur, p / previous_rate)).unwrap_or(Decimal::ZERO);
    Ok(PriceQuote { price: eur.round_dp(4), change_pct_day: change, as_of: quote.as_of })
}

impl PriceProvider for YahooProvider {
    fn name(&self) -> &'static str {
        SOURCE
    }

    fn handles(&self, target: &PriceTarget) -> bool {
        target.source_id(SOURCE).is_some()
    }

    fn fetch<'a>(&'a self, targets: &'a [PriceTarget]) -> BoxFuture<'a, QuoteResults> {
        Box::pin(async move {
            // One request per symbol, sequentially: a handful of instruments, and gentle on the API.
            let symbols: BTreeSet<&str> = targets.iter().filter_map(|t| t.source_id(SOURCE)).collect();
            let mut charts: HashMap<&str, Result<ChartQuote, String>> = HashMap::new();
            for symbol in symbols {
                charts.insert(symbol, self.chart(symbol).await.map_err(|e| format!("{e:#}")));
            }
            let currencies: BTreeSet<String> = charts
                .values()
                .filter_map(|c| c.as_ref().ok())
                .map(|c| major_unit(&c.currency).0)
                .filter(|c| c != "EUR")
                .collect();
            let mut rates: HashMap<String, Result<ChartQuote, String>> = HashMap::new();
            for currency in currencies {
                let rate = self.chart(&fx_symbol(&currency)).await.map_err(|e| format!("{e:#}"));
                rates.insert(currency, rate);
            }

            targets
                .iter()
                .map(|t| {
                    let symbol = t.source_id(SOURCE).unwrap_or_default();
                    let result = match charts.get(symbol) {
                        Some(Ok(chart)) => {
                            let currency = major_unit(&chart.currency).0;
                            match rates.get(&currency) {
                                Some(Err(e)) => Err(anyhow::anyhow!("EUR{currency} rate: {e}")),
                                Some(Ok(fx)) => to_eur(chart, Some(fx)),
                                None => to_eur(chart, None),
                            }
                        }
                        Some(Err(e)) => Err(anyhow::anyhow!(e.clone())),
                        None => Err(anyhow::anyhow!("no Yahoo symbol")),
                    };
                    (t.instrument_id, result)
                })
                .collect()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    const VWCE: &str = include_str!("fixtures/yahoo_chart_vwce_de.json");
    const NVDA: &str = include_str!("fixtures/yahoo_chart_nvda.json");
    const EURUSD: &str = include_str!("fixtures/yahoo_chart_eurusd.json");
    const NOT_FOUND: &str = include_str!("fixtures/yahoo_chart_not_found.json");

    #[test]
    fn parses_an_eur_etf() {
        let chart = parse(VWCE).unwrap();
        assert_eq!(chart.currency, "EUR");
        assert_eq!(chart.price.round_dp(2), dec!(131.08));
        // Friday's price against Thursday's close (the last bar is Friday's own).
        assert_eq!(chart.previous_close.map(|p| p.round_dp(2)), Some(dec!(130.32)));
        assert_eq!(chart.as_of, DateTime::from_timestamp(1_796_401_200, 0).unwrap());
        let eur = to_eur(&chart, None).unwrap();
        assert_eq!(eur.price, dec!(131.08));
        assert_eq!(eur.change_pct_day.round_dp(2), dec!(0.58));
    }

    #[test]
    fn converts_usd_with_the_fx_pair() {
        let nvda = parse(NVDA).unwrap();
        let fx = parse(EURUSD).unwrap();
        assert_eq!(nvda.currency, "USD");
        assert_eq!(fx.price.round_dp(4), dec!(1.1650));
        let eur = to_eur(&nvda, Some(&fx)).unwrap();
        // 177.55 USD / 1.165 = 152.40 EUR.
        assert_eq!(eur.price.round_dp(2), dec!(152.40));
        // The EUR change includes the currency move: EURUSD went from 1.168 (Thursday) to 1.165.
        let expected = change_pct(dec!(177.55) / dec!(1.165), dec!(175.44) / dec!(1.168));
        assert_eq!(eur.change_pct_day.round_dp(2), expected.round_dp(2));
        assert!(to_eur(&nvda, None).is_err());
    }

    #[test]
    fn pence_are_turned_into_pounds() {
        let quote = ChartQuote {
            currency: "GBp".into(),
            price: dec!(8600),
            previous_close: Some(dec!(8600)),
            as_of: Utc::now(),
        };
        let fx = ChartQuote { currency: "GBP".into(), price: dec!(0.86), previous_close: None, as_of: Utc::now() };
        let eur = to_eur(&quote, Some(&fx)).unwrap();
        assert_eq!(eur.price, dec!(100));
        assert_eq!(eur.change_pct_day, Decimal::ZERO);
        assert_eq!(fx_symbol(&major_unit("GBp").0), "EURGBP=X");
    }

    #[test]
    fn errors_are_reported() {
        let err = parse(NOT_FOUND).unwrap_err().to_string();
        assert!(err.contains("Not Found"), "{err}");
        assert!(parse("{\"chart\":{\"result\":[],\"error\":null}}").is_err());
        assert!(parse("Too Many Requests").is_err());
    }
}
