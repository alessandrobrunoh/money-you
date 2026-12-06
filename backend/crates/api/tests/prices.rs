//! Price feeds against the real database, on instruments created by each test (the seeded catalog is shared with
//! other test binaries and must keep the mockups' prices). No network: only the demo provider and fakes run.

mod common;

use api::prices::{
    self, BoxFuture, CoinGeckoProvider, DemoProvider, PriceProvider, PriceQuote, PriceTarget, QuoteResults,
    YahooProvider,
};
use chrono::{Duration, Utc};
use common::TestApp;
use entity::{instruments, price_bars, quotes};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, DatabaseConnection, EntityTrait, Set};
use uuid::Uuid;

/// A fresh instrument with a quote and yesterday's close at `close`.
async fn instrument(db: &DatabaseConnection, kind: &str, source: Option<(&str, &str)>, close: Decimal) -> Uuid {
    let id = Uuid::now_v7();
    let yesterday = Utc::now() - Duration::days(1);
    instruments::ActiveModel {
        id: Set(id),
        name: Set(format!("Test instrument {id}")),
        isin: Set(None),
        ticker: Set(format!("T{}", &id.simple().to_string()[20..])),
        kind: Set(kind.into()),
        currency: Set("EUR".into()),
        ter_pct: Set(None),
        distribution: Set(None),
        default_category: Set(None),
        tax_regime: Set(if kind == "crypto" { "crypto" } else { "standard" }.into()),
        created_at: Set(yesterday.into()),
        price_source: Set(source.map(|(s, _)| s.into())),
        price_source_id: Set(source.map(|(_, i)| i.into())),
    }
    .insert(db)
    .await
    .unwrap();
    quotes::ActiveModel {
        instrument_id: Set(id),
        price: Set(close),
        change_pct_day: Set(Decimal::ZERO),
        as_of: Set(yesterday.into()),
    }
    .insert(db)
    .await
    .unwrap();
    price_bars::ActiveModel { instrument_id: Set(id), day: Set(prices::rome_day(yesterday)), close: Set(close) }
        .insert(db)
        .await
        .unwrap();
    id
}

async fn quote(db: &DatabaseConnection, id: Uuid) -> quotes::Model {
    quotes::Entity::find_by_id(id).one(db).await.unwrap().unwrap()
}

#[tokio::test]
async fn the_demo_provider_moves_quotes_and_writes_todays_bar() {
    let app = TestApp::new().await;
    // Crypto trades every day, so the test does not depend on the weekday.
    let id = instrument(&app.db, "crypto", None, dec!(100)).await;
    let now = Utc::now();
    let today = prices::rome_day(now);
    let providers: Vec<Box<dyn PriceProvider>> = vec![Box::new(DemoProvider::new(now))];

    let targets = prices::load_targets(&app.db, Some(&[id]), today).await.unwrap();
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].last_close, Some(dec!(100)));
    assert_eq!(prices::refresh_with(&app.db, &providers, targets).await.unwrap(), 1);

    let moved = quote(&app.db, id).await;
    assert!(moved.price > dec!(90) && moved.price < dec!(110), "{}", moved.price);
    assert_eq!(moved.change_pct_day, ((moved.price / dec!(100) - Decimal::ONE) * dec!(100)).round_dp(4));
    assert!(moved.as_of >= (now - Duration::seconds(1)).fixed_offset());
    let bar = price_bars::Entity::find_by_id((id, today)).one(&app.db).await.unwrap().expect("today's bar");
    assert_eq!(bar.close, moved.price);

    // Running again the same day starts from yesterday's close again: same price, still one bar for today.
    let targets = prices::load_targets(&app.db, Some(&[id]), today).await.unwrap();
    assert_eq!(targets[0].last_close, Some(dec!(100)));
    prices::refresh_with(&app.db, &providers, targets).await.unwrap();
    assert_eq!(quote(&app.db, id).await.price, moved.price);
}

/// Prices one instrument and fails on every other.
struct Flaky {
    good: Uuid,
}

impl PriceProvider for Flaky {
    fn name(&self) -> &'static str {
        "flaky"
    }

    fn handles(&self, _: &PriceTarget) -> bool {
        true
    }

    fn fetch<'a>(&'a self, targets: &'a [PriceTarget]) -> BoxFuture<'a, QuoteResults> {
        Box::pin(async move {
            targets
                .iter()
                .map(|t| {
                    let result = if t.instrument_id == self.good {
                        Ok(PriceQuote { price: dec!(42.5), change_pct_day: dec!(1.25), as_of: Utc::now() })
                    } else {
                        Err(anyhow::anyhow!("symbol not found"))
                    };
                    (t.instrument_id, result)
                })
                .collect()
        })
    }
}

#[tokio::test]
async fn one_failing_instrument_does_not_abort_the_batch() {
    let app = TestApp::new().await;
    let bad = instrument(&app.db, "etf", Some(("yahoo", "NOPE.XX")), dec!(10)).await;
    let good = instrument(&app.db, "etf", Some(("yahoo", "GOOD.DE")), dec!(40)).await;
    let today = prices::rome_day(Utc::now());
    let targets = prices::load_targets(&app.db, Some(&[bad, good]), today).await.unwrap();
    let providers: Vec<Box<dyn PriceProvider>> = vec![Box::new(Flaky { good })];

    assert_eq!(prices::refresh_with(&app.db, &providers, targets).await.unwrap(), 1);
    let updated = quote(&app.db, good).await;
    assert_eq!((updated.price, updated.change_pct_day), (dec!(42.5), dec!(1.25)));
    assert_eq!(quote(&app.db, bad).await.price, dec!(10));
}

#[tokio::test]
async fn live_providers_only_touch_instruments_of_their_source() {
    let app = TestApp::new().await;
    let coin = instrument(&app.db, "crypto", Some(("coingecko", "bitcoin")), dec!(90000)).await;
    let etf = instrument(&app.db, "etf", Some(("yahoo", "VWCE.DE")), dec!(130)).await;
    let manual = instrument(&app.db, "bond", None, dec!(101)).await;
    let today = prices::rome_day(Utc::now());
    let targets = prices::load_targets(&app.db, Some(&[coin, etf, manual]), today).await.unwrap();
    let client = prices::http_client().unwrap();
    let (gecko, yahoo) = (CoinGeckoProvider::new(client.clone()), YahooProvider::new(client));
    let handled = |p: &dyn PriceProvider| {
        let mut ids: Vec<Uuid> = targets.iter().filter(|t| p.handles(t)).map(|t| t.instrument_id).collect();
        ids.sort();
        ids
    };
    assert_eq!(handled(&gecko), [coin]);
    assert_eq!(handled(&yahoo), [etf]);
}

#[tokio::test]
async fn refresh_quotes_follows_the_configured_provider() {
    // `none` (the test default) touches nothing.
    let app = TestApp::new().await;
    assert_eq!(prices::refresh_quotes(&app.state).await.unwrap(), 0);
    // An unknown provider is a configuration error, recorded by the job instead of silently ignored.
    let misconfigured = TestApp::with_config(|c| c.price_provider = "bloomberg".into()).await;
    assert!(prices::refresh_quotes(&misconfigured.state).await.is_err());
}
