//! `PRICE_PROVIDER=demo`: a deterministic walk that keeps a demo alive without any network.
//!
//! Today's price is the last close before today moved by a small pseudo-random percentage seeded by the instrument
//! id and the date, so every run on the same day (and every API instance) computes the same price, and tomorrow
//! continues from today's close. Exchange-traded instruments only move on weekdays; crypto moves every day.

use chrono::{DateTime, Datelike, NaiveDate, Utc, Weekday};
use rust_decimal::Decimal;
use uuid::Uuid;

use super::{BoxFuture, PriceProvider, PriceQuote, PriceTarget, QuoteResults, change_pct, decimal, rome_day};

pub struct DemoProvider {
    now: DateTime<Utc>,
}

impl DemoProvider {
    /// Prices as of `now` (normally `Utc::now()`).
    pub fn new(now: DateTime<Utc>) -> Self {
        Self { now }
    }

    fn day(&self) -> NaiveDate {
        rome_day(self.now)
    }

    /// The deterministic quote for one target, or `None` when it has no previous close.
    pub fn quote(&self, target: &PriceTarget) -> Option<PriceQuote> {
        let last = target.last_close.filter(|c| *c > Decimal::ZERO)?;
        let vol = daily_vol(&target.kind);
        // Bounded noise in [-2.5 vol, 2.5 vol]: small, believable moves.
        let pct = (unit(target.instrument_id, self.day()) * 2.0 - 1.0) * 2.5 * vol;
        let factor = decimal(1.0 + pct).ok()?;
        let price = (last * factor).round_dp(4).max(Decimal::new(1, 4));
        Some(PriceQuote { price, change_pct_day: change_pct(price, last), as_of: self.now })
    }
}

impl PriceProvider for DemoProvider {
    fn name(&self) -> &'static str {
        "demo"
    }

    fn handles(&self, target: &PriceTarget) -> bool {
        target.last_close.is_some() && (target.kind == "crypto" || is_weekday(self.day()))
    }

    fn fetch<'a>(&'a self, targets: &'a [PriceTarget]) -> BoxFuture<'a, QuoteResults> {
        Box::pin(async move {
            targets
                .iter()
                .map(|t| (t.instrument_id, self.quote(t).ok_or_else(|| anyhow::anyhow!("no previous close"))))
                .collect()
        })
    }
}

/// Typical daily volatility by instrument kind.
fn daily_vol(kind: &str) -> f64 {
    match kind {
        "crypto" => 0.025,
        "stock" => 0.012,
        "bond" => 0.0015,
        _ => 0.007,
    }
}

fn is_weekday(day: NaiveDate) -> bool {
    !matches!(day.weekday(), Weekday::Sat | Weekday::Sun)
}

/// Uniform in `[0, 1)` from the instrument id and the day (FNV-1a, then one LCG step to mix the bits).
fn unit(id: Uuid, day: NaiveDate) -> f64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in id.as_bytes().iter().chain(day.num_days_from_ce().to_le_bytes().iter()) {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    let mixed = hash.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
    (mixed >> 11) as f64 / (1u64 << 53) as f64
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn target(kind: &str, last: Option<Decimal>) -> PriceTarget {
        PriceTarget {
            instrument_id: Uuid::from_u128(42),
            ticker: "TEST".into(),
            kind: kind.into(),
            price_source: None,
            price_source_id: None,
            last_close: last,
        }
    }

    fn at(s: &str) -> DateTime<Utc> {
        s.parse().unwrap()
    }

    #[test]
    fn same_day_same_price_next_day_moves_on() {
        let t = target("etf", Some(dec!(100)));
        let monday = DemoProvider::new(at("2026-12-07T10:00:00Z")).quote(&t).unwrap();
        let later = DemoProvider::new(at("2026-12-07T15:45:00Z")).quote(&t).unwrap();
        assert_eq!(monday.price, later.price);
        assert_eq!(monday.change_pct_day, later.change_pct_day);
        // Bounded by 2.5 × 0.7%.
        assert!(monday.change_pct_day.abs() <= dec!(1.75), "{}", monday.change_pct_day);
        let tuesday = DemoProvider::new(at("2026-12-08T10:00:00Z")).quote(&t).unwrap();
        assert_ne!(monday.price, tuesday.price);
    }

    #[test]
    fn exchange_traded_instruments_rest_on_weekends() {
        let sunday = DemoProvider::new(at("2026-12-06T12:00:00Z"));
        assert!(!sunday.handles(&target("etf", Some(dec!(100)))));
        assert!(sunday.handles(&target("crypto", Some(dec!(100)))));
        assert!(!sunday.handles(&target("crypto", None)));
    }

    #[test]
    fn unit_is_spread_over_the_interval() {
        let values: Vec<f64> = (0..1000)
            .map(|d| unit(Uuid::from_u128(7), NaiveDate::from_num_days_from_ce_opt(740_000 + d).unwrap()))
            .collect();
        assert!(values.iter().all(|v| (0.0..1.0).contains(v)));
        let mean = values.iter().sum::<f64>() / values.len() as f64;
        assert!((mean - 0.5).abs() < 0.05, "{mean}");
    }
}
