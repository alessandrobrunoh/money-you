mod common;

use axum::http::{Method, StatusCode};
use chrono::{Duration, Utc};
use entity::{instruments, platforms, price_bars, quotes};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, Set};
use uuid::Uuid;

/// A random, catalog-unique suffix (the tail of a v4 UUID).
fn unique() -> String {
    Uuid::new_v4().simple().to_string()[..10].to_uppercase()
}

async fn seed(app: &common::TestApp) -> (platforms::Model, instruments::Model) {
    let tag = unique();
    let platform = platforms::ActiveModel {
        id: Set(Uuid::now_v7()),
        slug: Set(format!("broker-{}", tag.to_lowercase())),
        name: Set(format!("Broker {tag}")),
        kind: Set("broker".into()),
        integration_methods: Set(vec!["csv".into(), "manual".into()]),
        initials: Set("BR".into()),
        color: Set("primary".into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    let instrument = instruments::ActiveModel {
        id: Set(Uuid::now_v7()),
        name: Set(format!("Catalog World {tag} UCITS ETF")),
        isin: Set(Some(format!("IE{tag}"))),
        ticker: Set(format!("C{tag}")),
        kind: Set("etf".into()),
        currency: Set("EUR".into()),
        ter_pct: Set(Some(dec!(0.19))),
        distribution: Set(Some("acc".into())),
        default_category: Set(Some("etf-core".into())),
        tax_regime: Set("standard".into()),
        created_at: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    quotes::ActiveModel {
        instrument_id: Set(instrument.id),
        price: Set(dec!(101.25)),
        change_pct_day: Set(dec!(0.8)),
        as_of: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    let today = Utc::now().date_naive();
    for days in 0..5 {
        price_bars::ActiveModel {
            instrument_id: Set(instrument.id),
            day: Set(today - Duration::days(days)),
            close: Set(dec!(100) + Decimal::from(days)),
        }
        .insert(&app.db)
        .await
        .unwrap();
    }
    (platform, instrument)
}

#[tokio::test]
async fn catalog_requires_authentication() {
    let app = common::TestApp::new().await;
    let (status, _) = app.send(Method::GET, "/instruments", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = app.send(Method::GET, "/platforms", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn platforms_filter_by_kind_and_name() {
    let app = common::TestApp::new().await;
    let (platform, _) = seed(&app).await;
    let user = app.register("Cat Alog").await;

    let (status, body) = user
        .get(&format!(
            "/platforms?kind=broker&q={}",
            platform.name.to_lowercase().replace(' ', "%20")
        ))
        .await;
    assert_eq!(status, StatusCode::OK);
    let list = body.as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["slug"], platform.slug);
    assert_eq!(
        list[0]["integrationMethods"],
        serde_json::json!(["csv", "manual"])
    );

    let (status, body) = user
        .get(&format!("/platforms?kind=bank&q={}", platform.slug))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.as_array().unwrap().is_empty());

    let (status, _) = user.get("/platforms?kind=spaceship").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn instrument_search_by_ticker_isin_and_words() {
    let app = common::TestApp::new().await;
    let (_, instrument) = seed(&app).await;
    let user = app.register("Cat Search").await;

    for q in [
        instrument.ticker.to_lowercase(),
        instrument.isin.clone().unwrap(),
    ] {
        let (status, body) = user.get(&format!("/instruments?q={q}")).await;
        assert_eq!(status, StatusCode::OK);
        let list = body.as_array().unwrap();
        assert_eq!(list.len(), 1, "query {q}");
        assert_eq!(list[0]["id"], instrument.id.to_string());
        assert_eq!(list[0]["quote"]["price"], 101.25);
    }

    // Every word must match somewhere (name, ticker or ISIN).
    let tag = &instrument.ticker[1..];
    let (_, body) = user
        .get(&format!("/instruments?q=world%20{tag}&kind=etf"))
        .await;
    assert_eq!(body.as_array().unwrap().len(), 1);
    let (_, body) = user
        .get(&format!("/instruments?q=world%20{tag}&kind=crypto"))
        .await;
    assert!(body.as_array().unwrap().is_empty());
    let (_, body) = user.get(&format!("/instruments?q=nomatch%20{tag}")).await;
    assert!(body.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn instrument_detail_and_prices() {
    let app = common::TestApp::new().await;
    let (_, instrument) = seed(&app).await;
    let user = app.register("Cat Detail").await;

    let (status, body) = user.get(&format!("/instruments/{}", instrument.id)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["terPct"], 0.19);
    assert_eq!(body["taxRegime"], "standard");
    assert_eq!(body["quote"]["changePctDay"], 0.8);

    let (status, body) = user
        .get(&format!("/instruments/{}/prices", instrument.id))
        .await;
    assert_eq!(status, StatusCode::OK);
    let bars = body["bars"].as_array().unwrap();
    assert_eq!(bars.len(), 5);
    assert!(
        bars[0]["day"].as_str() < bars[4]["day"].as_str(),
        "ascending by day"
    );
    assert_eq!(bars[4]["close"], 100.0);

    let from = (Utc::now().date_naive() - Duration::days(1)).format("%Y-%m-%d");
    let (_, body) = user
        .get(&format!(
            "/instruments/{}/prices?from={from}",
            instrument.id
        ))
        .await;
    assert_eq!(body["bars"].as_array().unwrap().len(), 2);

    let (status, _) = user.get(&format!("/instruments/{}", Uuid::now_v7())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = user
        .get(&format!(
            "/instruments/{}/prices?from=2026-02-01&to=2026-01-01",
            instrument.id
        ))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
