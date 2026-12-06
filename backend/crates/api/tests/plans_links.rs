//! Plans phase 2: submitter tracking, the monthly run recording transactions and crediting goals, and the
//! scheduled-plan job.

mod common;

use std::collections::HashMap;

use axum::http::StatusCode;
use chrono::Utc;
use common::{Client, TestApp};
use entity::{asset_categories, goal_funding_sources, instruments, persons, plan_versions, quotes};
use rust_decimal::{Decimal, dec};
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

async fn categories(app: &TestApp, account_id: Uuid) -> HashMap<String, Uuid> {
    asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .all(&app.db)
        .await
        .unwrap()
        .into_iter()
        .map(|c| (c.key, c.id))
        .collect()
}

/// A catalog ETF (unique ISIN/ticker), with a quote when `price` is given.
async fn instrument(app: &TestApp, price: Option<Decimal>) -> instruments::Model {
    let tag = Uuid::new_v4().simple().to_string()[..10].to_uppercase();
    let i = instruments::ActiveModel {
        id: Set(Uuid::now_v7()),
        name: Set(format!("Link ETF {tag}")),
        isin: Set(Some(format!("LK{tag}"))),
        ticker: Set(format!("L{tag}")),
        kind: Set("etf".into()),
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
    if let Some(price) = price {
        quotes::ActiveModel {
            instrument_id: Set(i.id),
            price: Set(price),
            change_pct_day: Set(Decimal::ZERO),
            as_of: Set(Utc::now().into()),
        }
        .insert(&app.db)
        .await
        .unwrap();
    }
    i
}

/// An active plan: 1000 €/month, items FTSE 44% (PAC day 2) = 440, Risparmio 18% = 180, Trading 20.
async fn active_plan(app: &TestApp, c: &Client<'_>) -> Value {
    let cats = categories(app, c.account_id).await;
    let (status, plan) = c.post(&c.acct("/plans"), json!({ "name": "Crescita", "monthlyAmount": 1000 })).await;
    assert_eq!(status, StatusCode::CREATED, "{plan}");
    let id = plan["id"].as_str().unwrap().to_owned();
    let targets: Vec<Value> = [("liquidita", 20), ("etf-core", 50), ("tematici", 10), ("crypto", 15), ("trading", 5)]
        .iter()
        .map(|(k, p)| json!({ "categoryId": cats[*k], "targetPct": p }))
        .collect();
    let (status, body) = c.put(&c.acct(&format!("/plans/{id}/targets")), json!({ "targets": targets })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = c
        .put(
            &c.acct(&format!("/plans/{id}/items")),
            json!({ "items": [
                { "kind": "investment", "label": "FTSE All-World", "categoryId": cats["etf-core"], "pct": 44, "pacDay": 2 },
                { "kind": "savings", "label": "Risparmio", "categoryId": cats["liquidita"], "pct": 18 },
                { "kind": "trading", "label": "Trading", "categoryId": cats["trading"], "amount": 20 }
            ]}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, plan) = c.post(&c.acct(&format!("/plans/{id}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    assert_eq!(plan["status"], "active");
    plan
}

async fn add_member(app: &TestApp, owner: &Client<'_>, member: &Client<'_>, role: &str) -> Uuid {
    let person = persons::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(owner.household_id),
        user_id: Set(Some(member.me["user"]["id"].as_str().unwrap().parse().unwrap())),
        display_name: Set("Mamma".into()),
        initials: Set("MA".into()),
        color: Set("secondary".into()),
        kind: Set("adult".into()),
        household_role: Set("member".into()),
        birth_date: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    api::domain::setup::grant(&app.db, owner.account_id, person.id, role, Some(owner.person_id)).await.unwrap();
    person.id
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| panic!("not a number: {v}"))
}

fn close(a: &Value, b: f64) {
    assert!((num(a) - b).abs() < 1e-6, "{a} != {b}");
}

#[tokio::test]
async fn submitter_is_recorded_and_only_they_can_withdraw() {
    let app = TestApp::new().await;
    let papa = app.register("Papa").await;
    let mamma = app.register("Mamma").await;
    let v1 = active_plan(&app, &papa).await;
    assert_eq!(v1["submittedBy"], papa.person_id.to_string());
    assert!(v1["submittedAt"].is_string());
    let mamma_person = add_member(&app, &papa, &mamma, "co_owner").await;

    // Papa drafts, Mamma submits: she is the submitter, so she withdraws and Papa cannot.
    let (status, v2) = papa.post(&papa.acct("/plans"), json!({ "basedOnId": v1["id"] })).await;
    assert_eq!(status, StatusCode::CREATED, "{v2}");
    assert!(v2["submittedBy"].is_null());
    let v2 = v2["id"].as_str().unwrap().to_owned();
    let (status, body) = mamma.post(&papa.acct(&format!("/plans/{v2}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "pending_approval");
    assert_eq!(body["submittedBy"], mamma_person.to_string());
    let (_, list) = papa.get(&papa.acct("/plans")).await;
    assert_eq!(list[0]["submittedBy"], mamma_person.to_string());

    let (status, body) = papa.post(&papa.acct(&format!("/plans/{v2}/withdraw")), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, body) = mamma.post(&papa.acct(&format!("/plans/{v2}/withdraw")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "withdrawn");

    // Rows submitted before the column existed fall back to the creator.
    let (_, v3) = papa.post(&papa.acct("/plans"), json!({ "basedOnId": v1["id"] })).await;
    let v3 = v3["id"].as_str().unwrap().to_owned();
    papa.post(&papa.acct(&format!("/plans/{v3}/submit")), json!({})).await;
    let row = plan_versions::Entity::find_by_id(v3.parse::<Uuid>().unwrap()).one(&app.db).await.unwrap().unwrap();
    let mut am: plan_versions::ActiveModel = row.into();
    am.submitted_by = Set(None);
    am.update(&app.db).await.unwrap();
    let (status, _) = mamma.post(&papa.acct(&format!("/plans/{v3}/withdraw")), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = papa.post(&papa.acct(&format!("/plans/{v3}/withdraw")), json!({})).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn done_records_the_transaction_and_credits_goals_and_undo_reverses_both() {
    let app = TestApp::new().await;
    let c = app.register("Mensile Link").await;
    let cats = categories(&app, c.account_id).await;
    let etf = instrument(&app, Some(dec!(100))).await;
    let (status, etf_h) = c
        .post(
            &c.acct("/holdings"),
            json!({ "kind": "security", "instrumentId": etf.id, "quantity": 1, "avgPrice": 100 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{etf_h}");
    let (status, cash_h) = c
        .post(
            &c.acct("/holdings"),
            json!({ "kind": "cash", "name": "Conto Revolut", "categoryId": cats["liquidita"], "balance": 1000 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{cash_h}");
    let plan = active_plan(&app, &c).await;
    let ftse_plan_item = plan["items"][0]["id"].clone();

    // Two goals draw on the FTSE item (300 + 200 = 500 > 440: scaled to 264 + 176); one on the savings item.
    let mut goal_ids = Vec::new();
    for (name, target) in [("Giappone", 5000), ("Auto", 260)] {
        let (status, g) = c.post(&c.acct("/goals"), json!({ "name": name, "targetAmount": target })).await;
        assert_eq!(status, StatusCode::CREATED, "{g}");
        goal_ids.push(g["id"].as_str().unwrap().to_owned());
    }
    let (status, body) = c
        .put(
            &c.acct(&format!("/goals/{}/funding", goal_ids[0])),
            json!({ "sources": [{ "planItemId": ftse_plan_item, "monthlyAmount": 300 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // The API refuses to over-book an item, but funding booked before the plan changed can exceed it: write the
    // second source directly.
    goal_funding_sources::ActiveModel {
        id: Set(Uuid::now_v7()),
        goal_id: Set(goal_ids[1].parse().unwrap()),
        plan_item_id: Set(Some(ftse_plan_item.as_str().unwrap().parse().unwrap())),
        label: Set("FTSE All-World".into()),
        monthly_amount: Set(dec!(200)),
    }
    .insert(&app.db)
    .await
    .unwrap();
    let (status, single) = c.post(&c.acct("/goals"), json!({ "name": "Emergenze", "targetAmount": 3000 })).await;
    assert_eq!(status, StatusCode::CREATED);
    let single_id = single["id"].as_str().unwrap().to_owned();
    let (status, _) = c
        .put(
            &c.acct(&format!("/goals/{single_id}/funding")),
            json!({ "sources": [{ "planItemId": plan["items"][1]["id"], "monthlyAmount": 100 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, run) = c.get(&c.acct("/monthly-runs/current")).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    let run_id = run["id"].as_str().unwrap().to_owned();
    let ftse = run["items"][0]["id"].as_str().unwrap().to_owned();
    let savings = run["items"][1]["id"].as_str().unwrap().to_owned();
    let item_path = |id: &str| c.acct(&format!("/monthly-runs/{run_id}/items/{id}"));

    // Validation: a holding of another account, a transaction without a holding.
    let other = app.register("Altro Link").await;
    let (_, foreign) = other
        .post(
            &other.acct("/holdings"),
            json!({ "kind": "security", "instrumentId": etf.id, "quantity": 1, "avgPrice": 1 }),
        )
        .await;
    let (status, _) = c.patch(&item_path(&ftse), json!({ "state": "done", "holdingId": foreign["id"] })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = c.patch(&item_path(&ftse), json!({ "state": "done", "recordTransaction": true })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    // Outsiders cannot touch the run.
    let (status, _) = other.patch(&item_path(&ftse), json!({ "state": "done" })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Done on the ETF: a `pac` of 440 € at 100 € → 4.4 units, source `plan`; both goals credited.
    let (status, run) = c.patch(&item_path(&ftse), json!({ "state": "done", "holdingId": etf_h["id"] })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    let item = &run["items"][0];
    assert_eq!(item["state"], "done");
    assert_eq!(item["holdingId"], etf_h["id"]);
    assert!(item["goalId"].is_null(), "two goals funded: no single goal link");
    let tx_id = item["transactionId"].as_str().expect("transaction recorded").to_owned();
    let (_, txs) = c.get(&c.acct(&format!("/transactions?holding={}", etf_h["id"].as_str().unwrap()))).await;
    let tx = txs["items"].as_array().unwrap().iter().find(|t| t["id"] == tx_id.as_str()).unwrap().clone();
    assert_eq!(tx["kind"], "pac");
    assert_eq!(tx["source"], "plan");
    close(&tx["quantity"], 4.4);
    close(&tx["amount"], 440.0);
    let (_, h) = c.get(&c.acct(&format!("/holdings/{}", etf_h["id"].as_str().unwrap()))).await;
    close(&h["quantity"], 5.4);
    let (_, g0) = c.get(&c.acct(&format!("/goals/{}", goal_ids[0]))).await;
    close(&g0["savedAmount"], 264.0);
    let (_, g1) = c.get(&c.acct(&format!("/goals/{}", goal_ids[1]))).await;
    close(&g1["savedAmount"], 176.0);
    let (_, contributions) = c.get(&c.acct(&format!("/goals/{}/contributions", goal_ids[1]))).await;
    assert_eq!(contributions[0]["monthlyRunItemId"], ftse.as_str());
    assert!(!contributions[0]["note"].as_str().unwrap().contains("[voce:"), "the tag is hidden");

    // Done again: nothing doubles.
    let (status, run) = c.patch(&item_path(&ftse), json!({ "state": "done", "holdingId": etf_h["id"] })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    assert_eq!(run["items"][0]["transactionId"], tx_id.as_str());
    let (_, g0) = c.get(&c.acct(&format!("/goals/{}", goal_ids[0]))).await;
    close(&g0["savedAmount"], 264.0);

    // Savings on the cash account: a `deposit`; one goal funded → linked on the item.
    let (status, run) = c.patch(&item_path(&savings), json!({ "state": "done", "holdingId": cash_h["id"] })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    assert_eq!(run["items"][1]["goalId"], single_id.as_str());
    let (_, cash) = c.get(&c.acct(&format!("/holdings/{}", cash_h["id"].as_str().unwrap()))).await;
    close(&cash["balance"], 1180.0);
    let (_, g) = c.get(&c.acct(&format!("/goals/{single_id}"))).await;
    close(&g["savedAmount"], 100.0);

    // Undo the ETF item: the transaction is reversed and the credits are taken back.
    let (status, run) = c.patch(&item_path(&ftse), json!({ "state": "todo" })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    let item = &run["items"][0];
    assert!(item["transactionId"].is_null());
    assert!(item["holdingId"].is_null());
    assert!(item["doneAt"].is_null());
    let (_, h) = c.get(&c.acct(&format!("/holdings/{}", etf_h["id"].as_str().unwrap()))).await;
    close(&h["quantity"], 1.0);
    let (_, txs) = c.get(&c.acct(&format!("/transactions?holding={}", etf_h["id"].as_str().unwrap()))).await;
    let original = txs["items"].as_array().unwrap().iter().find(|t| t["id"] == tx_id.as_str()).unwrap();
    assert!(original["reversedBy"].is_string());
    for goal in &goal_ids {
        let (_, g) = c.get(&c.acct(&format!("/goals/{goal}"))).await;
        close(&g["savedAmount"], 0.0);
        assert!(g["achievedAt"].is_null());
        let (_, list) = c.get(&c.acct(&format!("/goals/{goal}/contributions"))).await;
        assert!(list.as_array().unwrap().is_empty(), "{list}");
    }

    // Done without a holding still credits the goals (nothing recorded).
    let (status, run) = c.patch(&item_path(&ftse), json!({ "state": "done" })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    assert!(run["items"][0]["transactionId"].is_null());
    let (_, g1) = c.get(&c.acct(&format!("/goals/{}", goal_ids[1]))).await;
    close(&g1["savedAmount"], 176.0);
}

#[tokio::test]
async fn recording_needs_a_price() {
    let app = TestApp::new().await;
    let c = app.register("Senza Prezzo").await;
    let unpriced = instrument(&app, None).await;
    let (status, h) = c
        .post(
            &c.acct("/holdings"),
            json!({ "kind": "security", "instrumentId": unpriced.id, "quantity": 1, "avgPrice": 10 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{h}");
    active_plan(&app, &c).await;
    let (_, run) = c.get(&c.acct("/monthly-runs/current")).await;
    let path = c.acct(&format!(
        "/monthly-runs/{}/items/{}",
        run["id"].as_str().unwrap(),
        run["items"][0]["id"].as_str().unwrap()
    ));
    let (status, body) = c.patch(&path, json!({ "state": "done", "holdingId": h["id"] })).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    // Nothing was written: the item is still to do.
    let (_, run) = c.get(&c.acct("/monthly-runs/current")).await;
    assert_eq!(run["items"][0]["state"], "todo");
    // Opting out of the transaction just links the holding.
    let (status, run) =
        c.patch(&path, json!({ "state": "done", "holdingId": h["id"], "recordTransaction": false })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    assert!(run["items"][0]["transactionId"].is_null());
    assert_eq!(run["items"][0]["holdingId"], h["id"]);
}

#[tokio::test]
async fn promote_scheduled_job_activates_due_versions_once() {
    let app = TestApp::new().await;
    let c = app.register("Programmato").await;
    let v1 = active_plan(&app, &c).await;
    // A version scheduled for this month (as if approved last month for "from next month").
    let (_, v2) = c.post(&c.acct("/plans"), json!({ "basedOnId": v1["id"] })).await;
    let v2_id: Uuid = v2["id"].as_str().unwrap().parse().unwrap();
    let row = plan_versions::Entity::find_by_id(v2_id).one(&app.db).await.unwrap().unwrap();
    let mut am: plan_versions::ActiveModel = row.into();
    am.status = Set("scheduled".into());
    am.effective_from = Set(Some(api::domain::month::current()));
    am.update(&app.db).await.unwrap();

    let promoted = api::routes::plans::jobs::promote_scheduled(&app.state).await.unwrap();
    assert!(promoted >= 1);
    let (_, list) = c.get(&c.acct("/plans")).await;
    assert_eq!(list[0]["id"], v2_id.to_string());
    assert_eq!(list[0]["status"], "active");
    assert_eq!(list[1]["status"], "archived");
    // Idempotent: nothing left to promote for this account.
    api::routes::plans::jobs::promote_scheduled(&app.state).await.unwrap();
    let (_, again) = c.get(&c.acct("/plans")).await;
    assert_eq!(again[0]["status"], "active");
    let (_, audit) = c.get(&c.acct("/audit")).await;
    let activations = audit
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["action"] == "plan.activated" && e["subjectId"] == v2_id.to_string())
        .count();
    assert_eq!(activations, 1);
}
