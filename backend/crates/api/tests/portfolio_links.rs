//! Portfolio phase 2: snapshot and alert jobs, taxes with pro rata and carried-forward losses, CSV imports.

mod common;

use axum::http::StatusCode;
use chrono::{Datelike, Duration, NaiveDate, Utc};
use common::{Client, TestApp};
use entity::{asset_categories, instruments, portfolio_snapshots, price_alerts, quotes};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

fn unique() -> String {
    Uuid::new_v4().simple().to_string()[..10].to_uppercase()
}

async fn instrument(app: &TestApp, kind: &str, price: Decimal) -> instruments::Model {
    let tag = unique();
    let i = instruments::ActiveModel {
        id: Set(Uuid::now_v7()),
        name: Set(format!("Strumento {kind} {tag}")),
        isin: Set(Some(format!("PL{tag}"))),
        ticker: Set(format!("T{tag}")),
        kind: Set(kind.into()),
        currency: Set("EUR".into()),
        ter_pct: Set(None),
        distribution: Set(None),
        default_category: Set(Some("etf-core".into())),
        tax_regime: Set("standard".into()),
        created_at: Set(Utc::now().into()),
        ..Default::default()
    }
    .insert(&app.db)
    .await
    .unwrap();
    quotes::ActiveModel {
        instrument_id: Set(i.id),
        price: Set(price),
        change_pct_day: Set(Decimal::ZERO),
        as_of: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    i
}

async fn category(app: &TestApp, user: &Client<'_>, key: &str) -> Uuid {
    asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(user.account_id))
        .filter(asset_categories::Column::Key.eq(key))
        .one(&app.db)
        .await
        .unwrap()
        .unwrap()
        .id
}

async fn security(user: &Client<'_>, instrument: Uuid, qty: f64, avg: f64, opened_on: NaiveDate) -> Value {
    let (status, body) = user
        .post(
            &user.acct("/holdings"),
            json!({ "kind": "security", "instrumentId": instrument, "quantity": qty, "avgPrice": avg, "openedOn": opened_on }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body
}

async fn sell(user: &Client<'_>, holding: &Value, qty: f64, price: f64, day: NaiveDate) {
    let (status, body) = user
        .post(
            &user.acct("/transactions"),
            json!({ "holdingId": holding["id"], "kind": "sell", "quantity": qty, "unitPrice": price, "tradeDate": day }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| panic!("not a number: {v}"))
}

fn close(a: &Value, b: f64) {
    assert!((num(a) - b).abs() < 1e-6, "{a} != {b}");
}

fn d(y: i32, m: u32, day: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, day).unwrap()
}

// ---------- jobs ----------

#[tokio::test]
async fn snapshot_all_writes_one_snapshot_per_day() {
    let app = TestApp::new().await;
    let user = app.register("Snapshot").await;
    let empty = app.register("Senza posizioni").await;
    let etf = instrument(&app, "etf", dec!(50)).await;
    security(&user, etf.id, 4.0, 40.0, Utc::now().date_naive()).await;

    let written = api::routes::portfolio::jobs::snapshot_all(&app.state).await.unwrap();
    assert!(written >= 1);
    api::routes::portfolio::jobs::snapshot_all(&app.state).await.unwrap();
    let rows = portfolio_snapshots::Entity::find()
        .filter(portfolio_snapshots::Column::AccountId.eq(user.account_id))
        .all(&app.db)
        .await
        .unwrap();
    assert_eq!(rows.len(), 1, "same day = one row");
    assert_eq!(rows[0].day, Utc::now().date_naive());
    assert_eq!(rows[0].total_value, dec!(200));
    let none = portfolio_snapshots::Entity::find()
        .filter(portfolio_snapshots::Column::AccountId.eq(empty.account_id))
        .count(&app.db)
        .await
        .unwrap();
    assert_eq!(none, 0, "accounts without holdings are skipped");
}

#[tokio::test]
async fn check_alerts_notifies_once_a_day() {
    let app = TestApp::new().await;
    let user = app.register("Allarmi").await;
    let etf = instrument(&app, "etf", dec!(95)).await;
    security(&user, etf.id, 1.0, 90.0, Utc::now().date_naive()).await;
    let (status, below) =
        user.post(&user.acct("/alerts"), json!({ "instrumentId": etf.id, "kind": "below", "threshold": 100 })).await;
    assert_eq!(status, StatusCode::CREATED, "{below}");
    let (_, quiet) =
        user.post(&user.acct("/alerts"), json!({ "instrumentId": etf.id, "kind": "above", "threshold": 200 })).await;

    let alert_notes = |notes: &Value| {
        notes
            .as_array()
            .unwrap()
            .iter()
            .filter(|n| n["link"] == format!("/markets/{}", etf.id))
            .cloned()
            .collect::<Vec<_>>()
    };
    api::routes::portfolio::jobs::check_alerts(&app.state).await.unwrap();
    let (_, notes) = user.get("/notifications").await;
    let fired = alert_notes(&notes);
    assert_eq!(fired.len(), 1, "{notes}");
    assert!(fired[0]["title"].as_str().unwrap().contains(&etf.ticker));
    assert!(fired[0]["body"].as_str().unwrap().contains("è sceso a 95,00 €"), "{}", fired[0]["body"]);
    let (_, alerts) = user.get(&user.acct("/alerts")).await;
    let find = |id: &Value| alerts.as_array().unwrap().iter().find(|a| a["id"] == *id).unwrap().clone();
    assert!(find(&below["id"])["lastTriggeredAt"].is_string());
    assert!(find(&quiet["id"])["lastTriggeredAt"].is_null());

    // Within 24 hours it does not fire again; after that it does.
    api::routes::portfolio::jobs::check_alerts(&app.state).await.unwrap();
    let (_, notes) = user.get("/notifications").await;
    assert_eq!(alert_notes(&notes).len(), 1);
    let id: Uuid = below["id"].as_str().unwrap().parse().unwrap();
    let mut a = price_alerts::Entity::find_by_id(id).one(&app.db).await.unwrap().unwrap().into_active_model();
    a.last_triggered_at = Set(Some((Utc::now() - Duration::hours(25)).into()));
    a.update(&app.db).await.unwrap();
    api::routes::portfolio::jobs::check_alerts(&app.state).await.unwrap();
    let (_, notes) = user.get("/notifications").await;
    assert_eq!(alert_notes(&notes).len(), 2);
}

// ---------- taxes ----------

#[tokio::test]
async fn stamp_duty_is_pro_rata_and_bank_accounts_pay_the_flat_duty() {
    let app = TestApp::new().await;
    let user = app.register("Bollo").await;
    let today = Utc::now().date_naive();
    let year = today.year();
    let month_start = d(year, today.month(), 1);
    let days_in_year = if NaiveDate::from_ymd_opt(year, 2, 29).is_some() { 366.0 } else { 365.0 };
    let held = (d(year, 12, 31) - month_start).num_days() as f64 + 1.0;

    // 10 units bought on the 1st of this month at 100, quoted 150: 1500 × 0.2% × held / days.
    let etf = instrument(&app, "etf", dec!(150)).await;
    security(&user, etf.id, 10.0, 100.0, month_start).await;
    // Bank accounts since 1 January: 8.000 € pays 34,20; 1.000 € pays nothing.
    let liquidity = category(&app, &user, "liquidita").await;
    for (name, balance) in [("Conto grande", 8000), ("Conto piccolo", 1000)] {
        let (status, body) = user
            .post(
                &user.acct("/holdings"),
                json!({ "kind": "cash", "name": name, "categoryId": liquidity, "balance": balance, "openedOn": d(year, 1, 1) }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    let (status, t) = user.get(&user.acct("/taxes")).await;
    assert_eq!(status, StatusCode::OK, "{t}");
    let s = &t["stampDuty"];
    let expected = ((1500.0 * 0.002 * held / days_in_year) * 100.0).round() / 100.0;
    close(&s["securities"], expected);
    close(&s["securitiesBase"], 1500.0);
    close(&s["bankAccounts"], 34.2);
    close(&s["amount"], expected + 34.2);
    assert_eq!(s["cryptoLabel"], "IC-CRIPTO");
    let lines = s["lines"].as_array().unwrap();
    let etf_line = lines.iter().find(|l| l["kind"] == "securities").unwrap();
    assert_eq!(etf_line["days"], json!(held as i64));
    let big = lines.iter().find(|l| l["name"] == "Conto grande").unwrap();
    close(&big["base"], 8000.0);
    close(&big["amount"], 34.2);
    let small = lines.iter().find(|l| l["name"] == "Conto piccolo").unwrap();
    close(&small["amount"], 0.0);
}

#[tokio::test]
async fn losses_carry_forward_and_etf_gains_are_taxed_in_full() {
    let app = TestApp::new().await;
    let user = app.register("Minusvalenze").await;
    let year = Utc::now().year();
    let last = year - 1;
    let stock_a = instrument(&app, "stock", dec!(50)).await;
    let stock_b = instrument(&app, "stock", dec!(200)).await;
    let etf = instrument(&app, "etf", dec!(150)).await;

    // Last year: 10 shares bought at 100 on 2 January, all sold at 50 on 1 June → −500.
    let a = security(&user, stock_a.id, 10.0, 100.0, d(last, 1, 2)).await;
    sell(&user, &a, 10.0, 50.0, d(last, 6, 1)).await;
    // This year: a stock gain of 400 (redditi diversi) and an ETF gain of 100 (redditi di capitale).
    let b = security(&user, stock_b.id, 10.0, 100.0, d(year, 1, 1)).await;
    sell(&user, &b, 4.0, 200.0, Utc::now().date_naive()).await;
    let e = security(&user, etf.id, 10.0, 100.0, d(year, 1, 1)).await;
    sell(&user, &e, 2.0, 150.0, Utc::now().date_naive()).await;

    let (status, t) = user.get(&user.acct(&format!("/taxes?year={year}"))).await;
    assert_eq!(status, StatusCode::OK, "{t}");
    close(&t["income"]["capitalGains"], 100.0);
    close(&t["income"]["capitalTax"], 26.0);
    close(&t["income"]["otherGains"], 400.0);
    close(&t["income"]["carriedForwardUsed"], 400.0);
    close(&t["income"]["otherTax"], 0.0);
    close(&t["totals"]["realizedTax"], 26.0);
    close(&t["lossesCarriedForward"], 100.0);
    let line = &t["realized"]["lines"][0];
    assert_eq!(line["regime"], "standard");
    close(&line["carriedLossesUsed"], 400.0);
    close(&line["tax"], 26.0);
    let pools = t["lossCarryForward"]["pools"].as_array().unwrap();
    assert_eq!(pools.len(), 1);
    assert_eq!(pools[0]["year"], last);
    close(&pools[0]["amount"], 500.0);
    close(&pools[0]["usedThisYear"], 400.0);
    close(&pools[0]["remaining"], 100.0);
    assert_eq!(pools[0]["expiresOn"], format!("{}-12-31", last + 4));
    let classes: Vec<&str> =
        t["realizedSells"].as_array().unwrap().iter().map(|s| s["incomeClass"].as_str().unwrap()).collect();
    assert!(classes.contains(&"redditi_capitale") && classes.contains(&"redditi_diversi"));

    // Last year's report: the loss is new and the closed position paid duty for the days it was held.
    let (status, prev) = user.get(&user.acct(&format!("/taxes?year={last}"))).await;
    assert_eq!(status, StatusCode::OK, "{prev}");
    close(&prev["lossCarryForward"]["newThisYear"], 500.0);
    close(&prev["totals"]["realizedTax"], 0.0);
    let line =
        prev["stampDuty"]["lines"].as_array().unwrap().iter().find(|l| l["holdingId"] == a["id"]).unwrap().clone();
    close(&line["base"], 500.0);
    assert_eq!(line["days"], (d(last, 6, 1) - d(last, 1, 2)).num_days());
}

// ---------- CSV imports ----------

#[tokio::test]
async fn csv_import_end_to_end_through_confirm() {
    let app = TestApp::new().await;
    let user = app.register("Csv Import").await;
    let stranger = app.register("Csv Estraneo").await;
    let by_isin = instrument(&app, "etf", dec!(130)).await;
    let by_ticker = instrument(&app, "stock", dec!(20)).await;
    let content = format!(
        "Estratto conto titoli\n\nData operazione;Operazione;Descrizione;ISIN;Simbolo;Quantità;Prezzo;Controvalore;Commissioni\n\
         03/11/2026;Acquisto;Vanguard;{isin};;10;131,08;1.310,80;2,95\n\
         04/11/2026;Acquisto;Azione;;{ticker};5;20,00;100,00;0\n\
         05/11/2026;Acquisto;Titolo sconosciuto;XX0000000000;;1;10,00;10,00;0\n",
        isin = by_isin.isin.clone().unwrap(),
        ticker = by_ticker.ticker.to_lowercase(),
    );
    let body = json!({ "fileName": "movimenti.csv", "content": content });

    let (status, _) = stranger.post(&user.acct("/imports/csv"), body.clone()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, batch) = user.post(&user.acct("/imports/csv"), body.clone()).await;
    assert_eq!(status, StatusCode::CREATED, "{batch}");
    assert_eq!(batch["source"], "csv");
    assert_eq!(batch["status"], "pending");
    assert_eq!(batch["csv"]["delimiter"], ";");
    assert_eq!(batch["csv"]["decimalComma"], true);
    let rows = batch["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[0]["raw"]["matchedBy"], "isin");
    close(&rows[0]["confidence"], 1.0);
    assert_eq!(rows[0]["parsed"]["instrumentId"], by_isin.id.to_string());
    close(&rows[0]["parsed"]["amount"], 1310.8);
    close(&rows[0]["parsed"]["fees"], 2.95);
    assert_eq!(rows[0]["parsed"]["tradeDate"], "2026-11-03");
    assert_eq!(rows[1]["raw"]["matchedBy"], "ticker");
    assert_eq!(rows[1]["needsReview"], false);
    assert_eq!(rows[2]["raw"]["matchedBy"], "none");
    assert_eq!(rows[2]["needsReview"], true);

    // Confirm the two matched rows; the unknown one is rejected.
    let path = user.acct(&format!("/imports/{}", batch["id"].as_str().unwrap()));
    let (status, done) = user
        .post(&format!("{path}/confirm"), json!({ "rows": [{ "id": rows[0]["id"] }, { "id": rows[1]["id"] }] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(done["transactionIds"].as_array().unwrap().len(), 2);
    let (_, holdings) = user.get(&user.acct("/holdings")).await;
    let qty = |id: Uuid| {
        holdings
            .as_array()
            .unwrap()
            .iter()
            .find(|h| h["instrument"]["id"] == id.to_string())
            .map(|h| num(&h["quantity"]))
    };
    assert_eq!(qty(by_isin.id), Some(10.0));
    assert_eq!(qty(by_ticker.id), Some(5.0));

    // The same file again: rows are flagged as already imported.
    let (status, again) = user.post(&user.acct("/imports/csv"), body).await;
    assert_eq!(status, StatusCode::CREATED, "{again}");
    assert_eq!(again["rows"][0]["raw"]["duplicate"], true);
    assert_eq!(again["rows"][0]["needsReview"], true);

    // Limits and garbage.
    let (status, _) = user
        .post(&user.acct("/imports/csv"), json!({ "fileName": "big.csv", "content": "a".repeat(2 * 1024 * 1024 + 1) }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) =
        user.post(&user.acct("/imports/csv"), json!({ "fileName": "x.csv", "content": "ciao\nmondo" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}
