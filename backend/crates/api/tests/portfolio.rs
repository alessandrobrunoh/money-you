mod common;

use axum::http::StatusCode;
use chrono::{Datelike, Duration, Utc};
use entity::{
    account_grants, allocation_targets, asset_categories, instruments, persons, plan_versions, platforms,
    portfolio_snapshots, quotes,
};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

use common::{Client, TestApp};

// ---------- seeding (catalog rows are global: unique tickers/ISINs per test) ----------

fn unique() -> String {
    Uuid::new_v4().simple().to_string()[..10].to_uppercase()
}

struct Seed<'a> {
    kind: &'a str,
    regime: &'a str,
    category: Option<&'a str>,
    ter: Option<Decimal>,
    price: Decimal,
    change: Decimal,
}

impl Default for Seed<'_> {
    fn default() -> Self {
        Self {
            kind: "etf",
            regime: "standard",
            category: Some("etf-core"),
            ter: None,
            price: dec!(100),
            change: dec!(0),
        }
    }
}

async fn instrument(app: &TestApp, seed: Seed<'_>) -> instruments::Model {
    let tag = unique();
    let i = instruments::ActiveModel {
        id: Set(Uuid::now_v7()),
        name: Set(format!("Test {} {tag}", seed.kind)),
        isin: Set(Some(format!("PT{tag}"))),
        ticker: Set(format!("P{tag}")),
        kind: Set(seed.kind.into()),
        currency: Set("EUR".into()),
        ter_pct: Set(seed.ter),
        distribution: Set(None),
        default_category: Set(seed.category.map(Into::into)),
        tax_regime: Set(seed.regime.into()),
        created_at: Set(Utc::now().into()),
        ..Default::default()
    }
    .insert(&app.db)
    .await
    .unwrap();
    quotes::ActiveModel {
        instrument_id: Set(i.id),
        price: Set(seed.price),
        change_pct_day: Set(seed.change),
        as_of: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    i
}

async fn platform(app: &TestApp) -> platforms::Model {
    let tag = unique().to_lowercase();
    platforms::ActiveModel {
        id: Set(Uuid::now_v7()),
        slug: Set(format!("p-{tag}")),
        name: Set(format!("Platform {tag}")),
        kind: Set("broker".into()),
        integration_methods: Set(vec!["api_key".into(), "csv".into()]),
        initials: Set("PL".into()),
        color: Set("primary".into()),
        household_id: Set(None),
    }
    .insert(&app.db)
    .await
    .unwrap()
}

async fn category_id(app: &TestApp, user: &Client<'_>, key: &str) -> Uuid {
    asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(user.account_id))
        .filter(asset_categories::Column::Key.eq(key))
        .one(&app.db)
        .await
        .unwrap()
        .unwrap()
        .id
}

/// An active plan with targets per category key (owned by the plans module: inserted directly).
async fn active_plan(app: &TestApp, user: &Client<'_>, targets: &[(&str, Decimal)]) {
    let plan = plan_versions::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(user.account_id),
        number: Set(1),
        name: Set("Piano test".into()),
        note: Set(None),
        status: Set("active".into()),
        monthly_amount: Set(dec!(500)),
        tolerance_pts: Set(dec!(2)),
        effective_from: Set(None),
        effective_to: Set(None),
        based_on_id: Set(None),
        created_by: Set(Some(user.person_id)),
        created_at: Set(Utc::now().into()),
        ..Default::default()
    }
    .insert(&app.db)
    .await
    .unwrap();
    for (key, pct) in targets {
        allocation_targets::ActiveModel {
            plan_version_id: Set(plan.id),
            category_id: Set(category_id(app, user, key).await),
            target_pct: Set(*pct),
        }
        .insert(&app.db)
        .await
        .unwrap();
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| panic!("not a number: {v}"))
}

fn close(a: &Value, b: f64) {
    assert!((num(a) - b).abs() < 1e-6, "{a} != {b}");
}

async fn security(user: &Client<'_>, instrument: Uuid, qty: f64, avg: f64) -> Value {
    let (status, body) = user
        .post(
            &user.acct("/holdings"),
            json!({ "kind": "security", "instrumentId": instrument, "quantity": qty, "avgPrice": avg }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body
}

async fn trade(user: &Client<'_>, holding: &Value, kind: &str, qty: f64, price: f64, fees: f64) -> (StatusCode, Value) {
    user.post(
        &user.acct("/transactions"),
        json!({ "holdingId": holding["id"], "kind": kind, "quantity": qty, "unitPrice": price, "fees": fees }),
    )
    .await
}

// ---------- tests ----------

#[tokio::test]
async fn instruments_go_to_the_category_with_their_role() {
    let app = TestApp::new().await;
    let user = app.register("Roles").await;
    // A bond has no default key: it goes to the account's category with the `bond` role, whatever its key.
    let (status, _) = user
        .post(
            &user.acct("/categories"),
            json!({ "key": "reddito-fisso", "label": "Reddito fisso", "color": "secondary", "role": "bond" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let btp =
        instrument(&app, Seed { kind: "bond", regime: "government_bond", category: None, ..Default::default() }).await;
    let b = security(&user, btp.id, 1.0, 100.0).await;
    assert_eq!(b["category"]["key"], "reddito-fisso");
    assert_eq!(b["category"]["role"], "bond");
    // A thematic ETF lands in "tematici" through its default key's role.
    let smh = instrument(&app, Seed { category: Some("tematici"), ..Default::default() }).await;
    let s = security(&user, smh.id, 1.0, 100.0).await;
    assert_eq!(s["category"]["key"], "tematici");
    assert_eq!(s["category"]["role"], "thematic");
}

#[tokio::test]
async fn buying_recomputes_the_average_price_and_overselling_is_refused() {
    let app = TestApp::new().await;
    let user = app.register("Avg Price").await;
    let etf = instrument(&app, Seed { price: dec!(120), ..Default::default() }).await;

    // Category comes from the instrument's default; the starting quantity becomes an opening buy.
    let h = security(&user, etf.id, 10.0, 100.0).await;
    assert_eq!(h["category"]["key"], "etf-core");
    assert_eq!(h["category"]["role"], "equity");
    close(&h["quantity"], 10.0);
    close(&h["value"], 1200.0);
    close(&h["cost"], 1000.0);
    close(&h["gainPct"], 20.0);

    let (status, body) = trade(&user, &h, "buy", 10.0, 110.0, 1.0).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    // (1000 + 1100 + 1) / 20
    close(&body["holding"]["avgPrice"], 105.05);
    close(&body["holding"]["quantity"], 20.0);

    let (status, body) = trade(&user, &h, "sell", 25.0, 120.0, 0.0).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["message"], "Non puoi togliere 25 quote: in posizione ce ne sono 20");

    let (status, body) = trade(&user, &h, "sell", 5.0, 120.0, 1.0).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    close(&body["holding"]["quantity"], 15.0);
    close(&body["holding"]["avgPrice"], 105.05);

    let (status, detail) = user.get(&user.acct(&format!("/holdings/{}", h["id"].as_str().unwrap()))).await;
    assert_eq!(status, StatusCode::OK);
    close(&detail["value"], 1800.0);
    close(&detail["weightPct"], 100.0);
    assert_eq!(detail["recentTransactions"].as_array().unwrap().len(), 3);

    // A deposit makes no sense on a security; quantities must be positive.
    let (status, _) =
        user.post(&user.acct("/transactions"), json!({ "holdingId": h["id"], "kind": "deposit", "amount": 10 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = trade(&user, &h, "buy", -1.0, 10.0, 0.0).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) =
        user.post(&user.acct("/transactions"), json!({ "holdingId": h["id"], "kind": "teleport", "amount": 1 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn reversal_cancels_an_entry_once() {
    let app = TestApp::new().await;
    let user = app.register("Reverse Me").await;
    let etf = instrument(&app, Seed::default()).await;
    let h = security(&user, etf.id, 2.0, 50.0).await;

    let (_, bought) = trade(&user, &h, "buy", 2.0, 70.0, 0.0).await;
    close(&bought["holding"]["avgPrice"], 60.0);
    let tx_id = bought["transaction"]["id"].as_str().unwrap().to_owned();

    let (status, rev) = user.post(&user.acct(&format!("/transactions/{tx_id}/reverse")), json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{rev}");
    assert_eq!(rev["transaction"]["kind"], "sell");
    assert_eq!(rev["transaction"]["reversalOf"], tx_id);
    close(&rev["holding"]["quantity"], 2.0);
    close(&rev["holding"]["avgPrice"], 50.0);

    let (status, _) = user.post(&user.acct(&format!("/transactions/{tx_id}/reverse")), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let rev_id = rev["transaction"]["id"].as_str().unwrap();
    let (status, _) = user.post(&user.acct(&format!("/transactions/{rev_id}/reverse")), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);

    let (_, page) = user.get(&user.acct(&format!("/transactions?holding={}", h["id"].as_str().unwrap()))).await;
    let original = page["items"].as_array().unwrap().iter().find(|t| t["id"] == tx_id).unwrap().clone();
    assert_eq!(original["reversedBy"], rev_id);
}

#[tokio::test]
async fn cash_and_manual_holdings_follow_their_flows() {
    let app = TestApp::new().await;
    let user = app.register("Cash Flow").await;
    let cash = category_id(&app, &user, "liquidita").await;

    let (status, h) = user
        .post(&user.acct("/holdings"), json!({ "kind": "deposit", "name": "Conto deposito", "categoryId": cash, "balance": 1000, "interestRate": 2.25 }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{h}");
    close(&h["balance"], 1000.0);
    for (kind, amount, taxes) in [("deposit", 500.0, 0.0), ("withdrawal", 200.0, 0.0), ("interest", 10.0, 2.6)] {
        let (status, body) = user
            .post(
                &user.acct("/transactions"),
                json!({ "holdingId": h["id"], "kind": kind, "amount": amount, "taxes": taxes }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let id = h["id"].as_str().unwrap();
    let (_, detail) = user.get(&user.acct(&format!("/holdings/{id}"))).await;
    close(&detail["balance"], 1307.4);
    close(&detail["value"], 1307.4);
    // A buy on a bank account is refused.
    let (status, _) = trade(&user, &h, "buy", 1.0, 1.0, 0.0).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // PATCH of the balance is recorded as a value update.
    let (status, patched) =
        user.patch(&user.acct(&format!("/holdings/{id}")), json!({ "balance": 2000, "location": "Salvadanaio" })).await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    close(&patched["balance"], 2000.0);
    assert_eq!(patched["location"], "Salvadanaio");
    let (_, page) = user.get(&user.acct(&format!("/transactions?holding={id}&kind=value_update"))).await;
    assert_eq!(page["items"].as_array().unwrap().len(), 2);

    // Manual assets take a manual value; a security cannot.
    let (status, house) = user
        .post(
            &user.acct("/holdings"),
            json!({ "kind": "manual", "name": "Fondo pensione", "categoryId": cash, "manualValue": 15000 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{house}");
    let (status, _) = user.patch(&user.acct(&format!("/holdings/{id}")), json!({ "manualValue": 1 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Closing keeps the row, drops it from the list, and blocks new entries.
    let (status, _) = user.delete(&user.acct(&format!("/holdings/{id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = user.get(&user.acct("/holdings")).await;
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["id"], house["id"]);
    let (status, closed) = user.get(&user.acct(&format!("/holdings/{id}"))).await;
    assert_eq!(status, StatusCode::OK);
    assert!(closed["closedAt"].is_string());
    let (status, _) =
        user.post(&user.acct("/transactions"), json!({ "holdingId": id, "kind": "deposit", "amount": 1 })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = user.delete(&user.acct(&format!("/holdings/{id}"))).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn summary_totals_allocation_and_adherence() {
    let app = TestApp::new().await;
    let user = app.register("Summary User").await;
    let broker = platform(&app).await;
    let etf = instrument(&app, Seed { price: dec!(600), change: dec!(2), ..Default::default() }).await;
    let cash = category_id(&app, &user, "liquidita").await;

    // 10 × 600 = 6000 (cost 5000) on the broker; 4000 cash without platform.
    let (status, _) = user
        .post(&user.acct("/holdings"), json!({ "kind": "security", "instrumentId": etf.id, "platformId": broker.id, "quantity": 10, "avgPrice": 500 }))
        .await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = user
        .post(&user.acct("/holdings"), json!({ "kind": "cash", "name": "Conto", "categoryId": cash, "balance": 4000 }))
        .await;
    assert_eq!(status, StatusCode::CREATED);

    // Without a plan there is no adherence.
    let (status, s) = user.get(&user.acct("/portfolio")).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert!(s["adherencePct"].is_null());

    active_plan(&app, &user, &[("etf-core", dec!(50)), ("liquidita", dec!(50))]).await;
    let (_, s) = user.get(&user.acct("/portfolio")).await;
    close(&s["total"], 10000.0);
    close(&s["costBasis"], 5000.0);
    close(&s["unrealizedGain"], 1000.0);
    close(&s["unrealizedGainPct"], 20.0);
    // 6000 × 2 / 102
    close(&s["dayChange"], 117.65);
    // 60/40 against 50/50: deviations ±10 → 100 − 20
    close(&s["adherencePct"], 80.0);
    assert_eq!(s["activePlan"]["name"], "Piano test");
    let cats = s["allocation"]["categories"].as_array().unwrap();
    let etf_core = cats.iter().find(|c| c["key"] == "etf-core").unwrap();
    close(&etf_core["weightPct"], 60.0);
    close(&etf_core["deviationPts"], 10.0);
    assert_eq!(etf_core["offTarget"], true);
    let crypto = cats.iter().find(|c| c["key"] == "crypto").unwrap();
    close(&crypto["targetPct"], 0.0);
    assert_eq!(s["counts"]["holdings"], 2);
    assert_eq!(s["counts"]["platforms"], 1);
    assert_eq!(s["counts"]["categoriesOffTarget"], 2);
    let platforms = s["platforms"].as_array().unwrap();
    assert_eq!(platforms[0]["platformId"], broker.id.to_string());
    close(&platforms[0]["weightPct"], 60.0);
    assert!(platforms[1]["platformId"].is_null());

    // Holdings list: weights and category filter by key.
    let (_, list) = user.get(&user.acct("/holdings?category=etf-core")).await;
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 1);
    close(&list[0]["weightPct"], 60.0);
    close(&list[0]["changePctDay"], 2.0);

    // Snapshot then history: today's point is live, the snapshot of today is not duplicated.
    let (status, snap) = user.post(&user.acct("/portfolio/snapshots"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{snap}");
    close(&snap["totalValue"], 10000.0);
    close(&snap["netContributions"], 9000.0);
    close(&snap["byCategory"]["etf-core"], 6000.0);
    let (status, _) = user.post(&user.acct("/portfolio/snapshots"), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    let (status, history) = user.get(&user.acct("/portfolio/history?range=1m")).await;
    assert_eq!(status, StatusCode::OK, "{history}");
    let points = history["points"].as_array().unwrap();
    assert_eq!(points.len(), 1);
    assert_eq!(points[0]["live"], true);
    let (status, _) = user.get(&user.acct("/portfolio/history?range=7y")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn transactions_paginate_with_a_keyset_cursor() {
    let app = TestApp::new().await;
    let user = app.register("Pager").await;
    let cash = category_id(&app, &user, "liquidita").await;
    let (_, h) =
        user.post(&user.acct("/holdings"), json!({ "kind": "cash", "name": "Conto", "categoryId": cash })).await;
    let today = Utc::now().date_naive();
    // Two entries share a date, so the id breaks the tie.
    for days in [10, 3, 3, 1, 0] {
        let (status, body) = user
            .post(
                &user.acct("/transactions"),
                json!({ "holdingId": h["id"], "kind": "deposit", "amount": 100, "tradeDate": (today - Duration::days(days)).to_string() }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let mut seen = Vec::new();
    let mut cursor: Option<String> = None;
    let mut pages = 0;
    loop {
        let path = match &cursor {
            Some(c) => user.acct(&format!("/transactions?limit=2&before={c}")),
            None => user.acct("/transactions?limit=2"),
        };
        let (status, page) = user.get(&path).await;
        assert_eq!(status, StatusCode::OK, "{page}");
        pages += 1;
        for t in page["items"].as_array().unwrap() {
            seen.push((t["tradeDate"].as_str().unwrap().to_owned(), t["id"].as_str().unwrap().to_owned()));
        }
        match page["nextCursor"].as_str() {
            Some(c) => cursor = Some(c.to_owned()),
            None => break,
        }
    }
    assert_eq!(pages, 3);
    assert_eq!(seen.len(), 5);
    let mut sorted = seen.clone();
    sorted.sort_by(|a, b| b.cmp(a));
    assert_eq!(seen, sorted, "newest first, ids descending within a day");

    let (_, filtered) = user.get(&user.acct(&format!("/transactions?from={}", (today - Duration::days(3))))).await;
    assert_eq!(filtered["items"].as_array().unwrap().len(), 4);
    let (status, _) = user.get(&user.acct("/transactions?before=garbage")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let tomorrow = (today + Duration::days(1)).to_string();
    let (status, _) = user
        .post(
            &user.acct("/transactions"),
            json!({ "holdingId": h["id"], "kind": "deposit", "amount": 1, "tradeDate": tomorrow }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn another_household_gets_404() {
    let app = TestApp::new().await;
    let owner = app.register("Owner One").await;
    let other = app.register("Other Two").await;
    let etf = instrument(&app, Seed::default()).await;
    let h = security(&owner, etf.id, 1.0, 10.0).await;
    let hid = h["id"].as_str().unwrap();

    for path in ["/portfolio", "/holdings", "/transactions", "/categories", "/taxes", "/connections"] {
        let (status, _) = other.get(&owner.acct(path)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
    }
    let (status, _) = other.get(&owner.acct(&format!("/holdings/{hid}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Through their own account, the owner's holding id is still not found (no IDOR).
    let (status, _) = other.get(&other.acct(&format!("/holdings/{hid}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = other
        .post(&other.acct("/transactions"), json!({ "holdingId": hid, "kind": "buy", "quantity": 1, "unitPrice": 1 }))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = other.patch(&other.acct(&format!("/holdings/{hid}")), json!({ "name": "mine" })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_viewer_reads_but_cannot_record() {
    let app = TestApp::new().await;
    let owner = app.register("Owner Three").await;
    let viewer = app.register("Viewer Four").await;
    // Membership and grants belong to the households module: insert them directly.
    let person = persons::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(owner.household_id),
        user_id: Set(Some(viewer.me["user"]["id"].as_str().unwrap().parse().unwrap())),
        display_name: Set("Viewer Four".into()),
        initials: Set("VF".into()),
        color: Set("primary".into()),
        kind: Set("adult".into()),
        household_role: Set("member".into()),
        birth_date: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    account_grants::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(owner.account_id),
        person_id: Set(person.id),
        role: Set("viewer".into()),
        permission_overrides: Set(json!({})),
        approval_threshold: Set(None),
        expires_at: Set(None),
        status: Set("active".into()),
        granted_by: Set(Some(owner.person_id)),
        created_at: Set(Utc::now().into()),
        revoked_at: Set(None),
    }
    .insert(&app.db)
    .await
    .unwrap();

    let etf = instrument(&app, Seed::default()).await;
    let h = security(&owner, etf.id, 1.0, 10.0).await;
    let (status, list) = viewer.get(&owner.acct("/holdings")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 1);
    let (status, body) = viewer
        .post(
            &owner.acct("/transactions"),
            json!({ "holdingId": h["id"], "kind": "buy", "quantity": 1, "unitPrice": 10 }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["message"], "portfolio.write");
}

#[tokio::test]
async fn categories_crud_and_delete_conflicts() {
    let app = TestApp::new().await;
    let user = app.register("Cat Owner").await;

    let (status, list) = user.get(&user.acct("/categories")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 5);
    let roles: Vec<(&str, &str)> =
        list.as_array().unwrap().iter().map(|c| (c["key"].as_str().unwrap(), c["role"].as_str().unwrap())).collect();
    assert_eq!(
        roles,
        [
            ("liquidita", "cash"),
            ("etf-core", "equity"),
            ("tematici", "thematic"),
            ("crypto", "crypto"),
            ("trading", "trading")
        ]
    );

    // An explicit role wins; an unknown one is a 422; PATCH changes it.
    let (status, bonds) = user
        .post(
            &user.acct("/categories"),
            json!({ "key": "reddito", "label": "Reddito fisso", "color": "secondary", "role": "bond" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{bonds}");
    assert_eq!(bonds["role"], "bond");
    let (status, body) =
        user.post(&user.acct("/categories"), json!({ "key": "x", "label": "X", "color": "x", "role": "stocks" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(body["error"]["details"]["role"].is_array());
    let bonds_id = bonds["id"].as_str().unwrap();
    let (status, patched) =
        user.patch(&user.acct(&format!("/categories/{bonds_id}")), json!({ "role": "other" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(patched["role"], "other");
    let (status, _) = user.patch(&user.acct(&format!("/categories/{bonds_id}")), json!({ "role": "nope" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = user.delete(&user.acct(&format!("/categories/{bonds_id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, cat) = user
        .post(&user.acct("/categories"), json!({ "key": "immobili", "label": "Immobili", "color": "tertiary" }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{cat}");
    assert_eq!(cat["sort"], 5);
    // Without a role it is guessed from key and label.
    assert_eq!(cat["role"], "real_estate");
    let (status, _) =
        user.post(&user.acct("/categories"), json!({ "key": "immobili", "label": "Doppia", "color": "x" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) =
        user.post(&user.acct("/categories"), json!({ "key": "Not A Slug", "label": "x", "color": "x" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let id = cat["id"].as_str().unwrap();
    let (status, patched) = user.patch(&user.acct(&format!("/categories/{id}")), json!({ "label": "Casa" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(patched["label"], "Casa");

    let (status, h) = user
        .post(
            &user.acct("/holdings"),
            json!({ "kind": "manual", "name": "Casa al mare", "categoryId": id, "manualValue": 1000 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{h}");
    let (status, _) = user.delete(&user.acct(&format!("/categories/{id}"))).await;
    assert_eq!(status, StatusCode::CONFLICT);
    // Moving the holding away is not enough while a plan targets the category.
    let trading = category_id(&app, &user, "trading").await;
    let (status, _) = user
        .patch(&user.acct(&format!("/holdings/{}", h["id"].as_str().unwrap())), json!({ "categoryId": trading }))
        .await;
    assert_eq!(status, StatusCode::OK);
    active_plan(&app, &user, &[("immobili", dec!(10))]).await;
    let (status, _) = user.delete(&user.acct(&format!("/categories/{id}"))).await;
    assert_eq!(status, StatusCode::CONFLICT);

    let (status, spare) =
        user.post(&user.acct("/categories"), json!({ "key": "spare", "label": "Spare", "color": "x" })).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, _) = user.delete(&user.acct(&format!("/categories/{}", spare["id"].as_str().unwrap()))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn taxes_are_computed_from_sells_and_values() {
    let app = TestApp::new().await;
    let user = app.register("Tax Payer").await;
    let etf = instrument(&app, Seed { price: dec!(150), ter: Some(dec!(0.2)), ..Default::default() }).await;
    let btc = instrument(
        &app,
        Seed { kind: "crypto", regime: "crypto", category: Some("crypto"), price: dec!(1600), ..Default::default() },
    )
    .await;

    // Held since 1 January, so the pro rata stamp duty covers the whole year.
    let jan_1 = format!("{}-01-01", Utc::now().year());
    let held_all_year = |instrument: Uuid, qty: f64, avg: f64| json!({ "kind": "security", "instrumentId": instrument, "quantity": qty, "avgPrice": avg, "openedOn": jan_1 });
    let (status, e) = user.post(&user.acct("/holdings"), held_all_year(etf.id, 10.0, 100.0)).await;
    assert_eq!(status, StatusCode::CREATED, "{e}");
    let (status, _) = trade(&user, &e, "sell", 4.0, 150.0, 0.0).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, b) = user.post(&user.acct("/holdings"), held_all_year(btc.id, 1.0, 1000.0)).await;
    assert_eq!(status, StatusCode::CREATED, "{b}");
    let (status, _) = trade(&user, &b, "sell", 0.5, 1600.0, 0.0).await;
    assert_eq!(status, StatusCode::CREATED);

    let year = Utc::now().year();
    let (status, t) = user.get(&user.acct(&format!("/taxes?year={year}"))).await;
    assert_eq!(status, StatusCode::OK, "{t}");
    let lines = t["realized"]["lines"].as_array().unwrap();
    let standard = lines.iter().find(|l| l["regime"] == "standard").unwrap();
    // 4 × (150 − 100) = 200 at 26%
    close(&standard["net"], 200.0);
    close(&standard["tax"], 52.0);
    let crypto = lines.iter().find(|l| l["regime"] == "crypto").unwrap();
    // 0.5 × (1600 − 1000) = 300 at 33% (2026 rule)
    close(&crypto["net"], 300.0);
    if year >= 2026 {
        close(&crypto["tax"], 99.0);
    }
    assert_eq!(t["realizedSells"].as_array().unwrap().len(), 2);

    // Remaining: 6 × 150 = 900 ETF, 0.5 × 1600 = 800 crypto.
    close(&t["stampDuty"]["securitiesBase"], 900.0);
    close(&t["stampDuty"]["securities"], 1.8);
    close(&t["stampDuty"]["crypto"], 1.6);
    close(&t["fundCosts"]["amount"], 1.8);
    close(&t["totals"]["annualCosts"], 5.2);
    // Unrealized: ETF 6 × 50 = 300 → 78; crypto 0.5 × 600 = 300.
    let unrealized = t["unrealized"]["lines"].as_array().unwrap();
    close(&unrealized.iter().find(|l| l["regime"] == "standard").unwrap()["tax"], 78.0);

    let (status, empty) = user.get(&user.acct(&format!("/taxes?year={}", year - 1))).await;
    assert_eq!(status, StatusCode::OK);
    assert!(empty["realized"]["lines"].as_array().unwrap().is_empty());
    let (status, _) = user.get(&user.acct(&format!("/taxes?year={}", year + 1))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn connections_never_take_credentials() {
    let app = TestApp::new().await;
    let user = app.register("Connector").await;
    let p = platform(&app).await;

    let (status, _) = user
        .post(
            &user.acct("/connections"),
            json!({ "platformId": p.id, "method": "api_key", "apiKey": "secret", "apiSecret": "s" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) =
        user.post(&user.acct("/connections"), json!({ "platformId": p.id, "method": "carrier_pigeon" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, c) = user.post(&user.acct("/connections"), json!({ "platformId": p.id, "method": "api_key" })).await;
    assert_eq!(status, StatusCode::CREATED, "{c}");
    assert_eq!(c["hasCredentials"], false);
    assert!(c.get("secretRef").is_none());
    assert_eq!(c["platform"]["slug"], p.slug);
    let (status, _) = user.post(&user.acct("/connections"), json!({ "platformId": p.id, "method": "api_key" })).await;
    assert_eq!(status, StatusCode::CONFLICT);

    let id = c["id"].as_str().unwrap();
    let (status, synced) = user.post(&user.acct(&format!("/connections/{id}/sync")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{synced}");
    assert!(synced["lastSyncAt"].is_string());

    let (status, off) =
        user.patch(&user.acct(&format!("/connections/{id}")), json!({ "status": "disconnected" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(off["status"], "disconnected");
    let (status, _) = user.post(&user.acct(&format!("/connections/{id}/sync")), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = user.patch(&user.acct(&format!("/connections/{id}")), json!({ "status": "syncing" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, _) = user.delete(&user.acct(&format!("/connections/{id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = user.get(&user.acct("/connections")).await;
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn a_disconnected_connection_reconnects_with_another_method() {
    let app = TestApp::new().await;
    let user = app.register("Switcher").await;
    let p = platform(&app).await;
    let (_, c) = user
        .post(
            &user.acct("/connections"),
            json!({ "platformId": p.id, "method": "api_key", "consentExpiresAt": "2027-01-01T00:00:00Z" }),
        )
        .await;
    let id = c["id"].as_str().unwrap();
    let url = user.acct(&format!("/connections/{id}"));
    user.patch(&url, json!({ "status": "disconnected" })).await;

    // Only the platform's integration methods are accepted.
    let (status, body) = user.patch(&url, json!({ "status": "active", "method": "psd2" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(body.to_string().contains("non si collega con questo metodo"), "{body}");
    let (status, _) = user.patch(&url, json!({ "method": "fax" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Another live connection with the same platform and method blocks the switch.
    let (_, other) = user.post(&user.acct("/connections"), json!({ "platformId": p.id, "method": "csv" })).await;
    let (status, _) = user.patch(&url, json!({ "status": "active", "method": "csv" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let other_id = other["id"].as_str().unwrap();
    user.delete(&user.acct(&format!("/connections/{other_id}"))).await;

    let (status, on) = user.patch(&url, json!({ "status": "active", "method": "csv" })).await;
    assert_eq!(status, StatusCode::OK, "{on}");
    assert_eq!(on["id"], id);
    assert_eq!(on["method"], "csv");
    assert_eq!(on["status"], "active");
    assert!(on["consentExpiresAt"].is_null(), "the old method's consent is dropped: {on}");
    let (_, list) = user.get(&user.acct("/connections")).await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    // Reconnecting the same method again is a no-op switch.
    let (status, same) = user.patch(&url, json!({ "method": "csv" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(same["method"], "csv");
}

#[tokio::test]
async fn imports_review_then_confirm_into_transactions() {
    let app = TestApp::new().await;
    let user = app.register("Importer").await;
    let p = platform(&app).await;
    let btc = instrument(
        &app,
        Seed { kind: "crypto", regime: "crypto", category: Some("crypto"), price: dec!(60000), ..Default::default() },
    )
    .await;
    let link = instrument(
        &app,
        Seed { kind: "crypto", regime: "crypto", category: Some("crypto"), price: dec!(13), ..Default::default() },
    )
    .await;

    let (status, batch) = user
        .post(
            &user.acct("/imports"),
            json!({
                "fileName": "kraken_portfolio.png",
                "source": "screenshot_ai",
                "platformId": p.id,
                "rows": [
                    { "raw": { "text": "0,0505 BTC" }, "parsed": { "instrumentId": btc.id, "quantity": 0.0505, "amount": 3030 }, "confidence": 0.98 },
                    { "raw": { "text": "2,8 LINK?" }, "parsed": { "instrumentId": link.id, "quantity": 2.8, "amount": 37.42 }, "confidence": 0.6 },
                    { "parsed": { "instrumentId": btc.id, "quantity": 1, "amount": 1 }, "confidence": 0.99 }
                ]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{batch}");
    let rows = batch["rows"].as_array().unwrap();
    assert_eq!(rows[1]["needsReview"], true);
    let (r0, r1) = (rows[0]["id"].clone(), rows[1]["id"].clone());
    let path = user.acct(&format!("/imports/{}", batch["id"].as_str().unwrap()));

    let (status, _) = user.post(&format!("{path}/confirm"), json!({ "rows": [{ "id": r0 }, { "id": r1 }] })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, done) =
        user.post(&format!("{path}/confirm"), json!({ "rows": [{ "id": r0 }, { "id": r1, "quantity": 3 }] })).await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(done["status"], "confirmed");
    assert_eq!(done["transactionIds"].as_array().unwrap().len(), 2);
    let statuses: Vec<_> =
        done["rows"].as_array().unwrap().iter().map(|r| r["status"].as_str().unwrap().to_owned()).collect();
    assert_eq!(statuses, ["confirmed", "confirmed", "rejected"]);

    let (_, holdings) = user.get(&user.acct("/holdings?category=crypto")).await;
    let holdings = holdings.as_array().unwrap();
    assert_eq!(holdings.len(), 2);
    let link_h = holdings.iter().find(|h| h["instrument"]["id"] == link.id.to_string()).unwrap();
    close(&link_h["quantity"], 3.0);
    assert_eq!(link_h["platform"]["id"], p.id.to_string());

    let (status, _) = user.post(&format!("{path}/reject"), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, again) = user.get(&path).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["status"], "confirmed");
}

#[tokio::test]
async fn pac_and_alerts() {
    let app = TestApp::new().await;
    let user = app.register("Pac Alert").await;
    let etf = instrument(&app, Seed { price: dec!(95), ..Default::default() }).await;

    let (status, pac) = user
        .post(&user.acct("/recurring-investments"), json!({ "instrumentId": etf.id, "amount": 200, "dayOfMonth": 5 }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{pac}");
    assert_eq!(pac["ticker"], etf.ticker);
    let (status, _) = user
        .post(&user.acct("/recurring-investments"), json!({ "instrumentId": etf.id, "amount": 200, "dayOfMonth": 31 }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let pac_path = user.acct(&format!("/recurring-investments/{}", pac["id"].as_str().unwrap()));
    let (status, paused) = user.patch(&pac_path, json!({ "active": false, "amount": 150 })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(paused["active"], false);
    close(&paused["amount"], 150.0);
    let (status, _) = user.delete(&pac_path).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    security(&user, etf.id, 1.0, 90.0).await;
    let (status, below) =
        user.post(&user.acct("/alerts"), json!({ "instrumentId": etf.id, "kind": "below", "threshold": 100 })).await;
    assert_eq!(status, StatusCode::CREATED, "{below}");
    assert_eq!(below["triggered"], true);
    let (status, weight) =
        user.post(&user.acct("/alerts"), json!({ "instrumentId": etf.id, "kind": "weight", "threshold": 50 })).await;
    assert_eq!(status, StatusCode::CREATED);
    close(&weight["current"], 100.0);
    assert_eq!(weight["triggered"], true);
    let (status, _) =
        user.post(&user.acct("/alerts"), json!({ "instrumentId": etf.id, "kind": "weight", "threshold": 150 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, off) =
        user.patch(&user.acct(&format!("/alerts/{}", below["id"].as_str().unwrap())), json!({ "active": false })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(off["triggered"], false);
    let (_, list) = user.get(&user.acct("/alerts")).await;
    assert_eq!(list.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn history_year_to_date_starts_on_1_january() {
    let app = TestApp::new().await;
    let user = app.register("Da inizio anno").await;
    let today = Utc::now().with_timezone(&chrono_tz::Europe::Rome).date_naive();
    let jan1 = chrono::NaiveDate::from_ymd_opt(today.year(), 1, 1).unwrap();
    for (day, value) in [(jan1 - Duration::days(1), dec!(900)), (jan1, dec!(1000))] {
        portfolio_snapshots::ActiveModel {
            account_id: Set(user.account_id),
            day: Set(day),
            total_value: Set(value),
            net_contributions: Set(value),
            by_category: Set(json!({})),
        }
        .insert(&app.db)
        .await
        .unwrap();
    }
    let (status, history) = user.get(&user.acct("/portfolio/history?range=ytd")).await;
    assert_eq!(status, StatusCode::OK, "{history}");
    assert_eq!(history["range"], "ytd");
    let days: Vec<&str> = history["points"].as_array().unwrap().iter().map(|p| p["day"].as_str().unwrap()).collect();
    // 31 December is outside the window; 1 January is in (unless today is 1 January: only the live point then).
    assert!(!days.contains(&(jan1 - Duration::days(1)).to_string().as_str()), "{days:?}");
    if Utc::now().date_naive() > jan1 {
        assert_eq!(days[0], jan1.to_string());
    }
    assert_eq!(history["points"].as_array().unwrap().last().unwrap()["live"], true);
}
