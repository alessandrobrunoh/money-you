mod common;

use std::collections::HashMap;

use api::domain::month;
use axum::http::StatusCode;
use chrono::{NaiveDate, TimeZone, Utc};
use common::{Client, TestApp};
use entity::{asset_categories, audit_events, goal_funding_sources, goals};
use rust_decimal::dec;
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter, Set};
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

/// An active 1000 €/month plan with "Risparmio Revolut" (180 €) and "Trading" (20 €). Returns the plan detail.
async fn active_plan(app: &TestApp, c: &Client<'_>) -> Value {
    let cats = categories(app, c.account_id).await;
    let (_, plan) = c.post(&c.acct("/plans"), json!({ "name": "Crescita", "monthlyAmount": 1000 })).await;
    let id = plan["id"].as_str().unwrap().to_owned();
    let targets: Vec<Value> = [("liquidita", 40), ("etf-core", 40), ("tematici", 10), ("crypto", 5), ("trading", 5)]
        .iter()
        .map(|(k, p)| json!({ "categoryId": cats[*k], "targetPct": p }))
        .collect();
    let (status, _) = c.put(&c.acct(&format!("/plans/{id}/targets")), json!({ "targets": targets })).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = c
        .put(
            &c.acct(&format!("/plans/{id}/items")),
            json!({ "items": [
                { "kind": "savings", "label": "Risparmio Revolut", "pct": 18 },
                { "kind": "trading", "label": "Trading", "amount": 20 }
            ]}),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, plan) = c.post(&c.acct(&format!("/plans/{id}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    plan
}

/// A manual cash holding worth `value`: goals can only put aside money the account has (`exceeds_wealth`).
async fn cash(app: &TestApp, c: &Client<'_>, value: f64) {
    let cats = categories(app, c.account_id).await;
    let (status, body) = c
        .post(
            &c.acct("/holdings"),
            json!({ "kind": "manual", "name": "Conto", "categoryId": cats["liquidita"], "manualValue": value }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

fn item_id(plan: &Value, label: &str) -> String {
    plan["items"].as_array().unwrap().iter().find(|i| i["label"] == label).unwrap()["id"].as_str().unwrap().to_owned()
}

fn months_ahead(n: i32) -> String {
    month::add(month::current(), n).format("%Y-%m").to_string()
}

#[tokio::test]
async fn goal_projection_funding_and_contributions() {
    let app = TestApp::new().await;
    let c = app.register("Famiglia").await;
    let plan = active_plan(&app, &c).await;
    let risparmio = item_id(&plan, "Risparmio Revolut");
    let trading = item_id(&plan, "Trading");
    cash(&app, &c, 10_000.0).await;

    // Giappone: 1860 of 3000 saved, deadline in 8 months.
    let (status, goal) = c
        .post(
            &c.acct("/goals"),
            json!({
                "name": "Giappone 2027",
                "icon": "flight",
                "targetAmount": 3000,
                "savedAmount": 1860,
                "deadline": months_ahead(8),
                "holdingPolicy": "liquid"
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{goal}");
    let goal_id = goal["id"].as_str().unwrap().to_owned();
    assert_eq!(goal["projection"]["status"], "unfunded");
    assert_eq!(goal["projection"]["monthsToDeadline"], 8);
    assert_eq!(goal["projection"]["requiredMonthly"], 142.5);
    assert_eq!(goal["projection"]["progressPct"], 62.0);

    // Funded by 180 €/month of "Risparmio Revolut": 1140 / 180 → 7 months, on track.
    let (status, goal) = c
        .put(
            &c.acct(&format!("/goals/{goal_id}/funding")),
            json!({ "sources": [{ "planItemId": risparmio, "monthlyAmount": 180 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{goal}");
    assert_eq!(goal["funding"][0]["label"], "Risparmio Revolut");
    let p = &goal["projection"];
    assert_eq!(p["monthlyFunding"], 180.0);
    assert_eq!(p["monthsToTarget"], 7);
    assert_eq!(p["projectedCompletion"], format!("{}-01", months_ahead(7)));
    assert_eq!(p["onTrack"], true);
    assert_eq!(p["status"], "on_track");
    assert_eq!(p["shortHorizon"], true);
    assert!(goal["coherence"]["warnings"].as_array().unwrap().is_empty());
    assert_eq!(goal["coherence"]["fundingTotal"], 180.0);
    assert_eq!(goal["coherence"]["unearmarked"], 820.0);

    // A source cannot earmark more than its item, nor point to another account's plan.
    let (status, _) = c
        .put(
            &c.acct(&format!("/goals/{goal_id}/funding")),
            json!({ "sources": [{ "planItemId": trading, "monthlyAmount": 40 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let other = app.register("Altra famiglia").await;
    let other_plan = active_plan(&app, &other).await;
    let (status, _) = c
        .put(
            &c.acct(&format!("/goals/{goal_id}/funding")),
            json!({ "sources": [{ "planItemId": item_id(&other_plan, "Trading"), "monthlyAmount": 10 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // A slower goal: MacBook with 20 €/month from Trading and a 6-month deadline is late.
    let (_, mac) = c
        .post(
            &c.acct("/goals"),
            json!({ "name": "MacBook Pro", "targetAmount": 2800, "savedAmount": 1150, "deadline": months_ahead(6) }),
        )
        .await;
    let mac_id = mac["id"].as_str().unwrap().to_owned();
    let (_, mac) = c
        .put(
            &c.acct(&format!("/goals/{mac_id}/funding")),
            json!({ "sources": [{ "planItemId": trading, "monthlyAmount": 20 }, { "label": "Spese mensili", "monthlyAmount": 20 }] }),
        )
        .await;
    assert_eq!(mac["projection"]["status"], "late");
    assert_eq!(mac["projection"]["monthlyFunding"], 40.0);
    assert_eq!(mac["projection"]["requiredMonthly"], 275.0);

    // Another goal cannot book what Giappone already takes from the 180 € item.
    let (_, fondo) = c
        .post(&c.acct("/goals"), json!({ "name": "Fondo emergenza", "kind": "emergency_fund", "targetAmount": 7200 }))
        .await;
    let fondo_id = fondo["id"].as_str().unwrap().to_owned();
    let (status, err) = c
        .put(
            &c.acct(&format!("/goals/{fondo_id}/funding")),
            json!({ "sources": [{ "planItemId": risparmio, "monthlyAmount": 100 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err["error"]["details"]["monthlyAmount"][0]["code"], "exceeds_item");
    assert_eq!(
        err["error"]["details"]["monthlyAmount"][0]["message"],
        "Da «Risparmio Revolut» restano liberi 0 €/mese"
    );
    // Giappone's own booking does not count against itself, but two of its sources on one item add up.
    let (status, err) = c
        .put(
            &c.acct(&format!("/goals/{goal_id}/funding")),
            json!({ "sources": [
                { "planItemId": risparmio, "monthlyAmount": 100 },
                { "planItemId": risparmio, "label": "Extra", "monthlyAmount": 100 }
            ]}),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        err["error"]["details"]["monthlyAmount"][0]["message"],
        "Da «Risparmio Revolut» restano liberi 180 €/mese"
    );
    // Lowering Giappone to 140 leaves 40 € for the fund.
    let (status, _) = c
        .put(
            &c.acct(&format!("/goals/{goal_id}/funding")),
            json!({ "sources": [{ "planItemId": risparmio, "monthlyAmount": 140 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, err) = c
        .put(
            &c.acct(&format!("/goals/{fondo_id}/funding")),
            json!({ "sources": [{ "planItemId": risparmio, "monthlyAmount": 50 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        err["error"]["details"]["monthlyAmount"][0]["message"],
        "Da «Risparmio Revolut» restano liberi 40 €/mese"
    );
    let (status, _) = c
        .put(
            &c.acct(&format!("/goals/{goal_id}/funding")),
            json!({ "sources": [{ "planItemId": risparmio, "monthlyAmount": 180 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    // Funding booked before the plan changed can still exceed an item: the coherence check flags it, in Italian
    // amounts.
    goal_funding_sources::ActiveModel {
        id: Set(Uuid::now_v7()),
        goal_id: Set(fondo_id.parse().unwrap()),
        plan_item_id: Set(Some(risparmio.parse().unwrap())),
        label: Set("Risparmio Revolut".into()),
        monthly_amount: Set(dec!(100)),
    }
    .insert(&app.db)
    .await
    .unwrap();
    let (_, fondo) = c.get(&c.acct(&format!("/goals/{fondo_id}"))).await;
    let warnings = fondo["coherence"]["warnings"].as_array().unwrap();
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert_eq!(warnings[0]["code"], "funding_exceeds_item");
    assert_eq!(warnings[0]["planItemId"], risparmio.as_str());
    assert_eq!(warnings[0]["excess"], 100.0);
    assert_eq!(
        warnings[0]["message"],
        "Gli obiettivi prenotano 280 €/mese da «Risparmio Revolut», che vale 180 €/mese"
    );

    // List: summary and coherence.
    let (status, list) = c.get(&c.acct("/goals")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list["goals"].as_array().unwrap().len(), 3);
    assert_eq!(list["summary"]["totalSaved"], 3010.0);
    assert_eq!(list["summary"]["totalMonthly"], 320.0);
    assert_eq!(list["summary"]["onTrack"], 1);
    assert_eq!(list["coherence"]["fundingTotal"], 320.0);

    // Contributions: reaching the target sets achievedAt.
    let (status, res) =
        c.post(&c.acct(&format!("/goals/{goal_id}/contributions")), json!({ "amount": 1140, "note": "bonus" })).await;
    assert_eq!(status, StatusCode::CREATED, "{res}");
    assert_eq!(res["goal"]["savedAmount"], 3000.0);
    assert!(res["goal"]["achievedAt"].is_string());
    assert_eq!(res["goal"]["projection"]["status"], "reached");
    let (status, _) = c.post(&c.acct(&format!("/goals/{goal_id}/contributions")), json!({ "amount": -5000 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (_, res) = c.post(&c.acct(&format!("/goals/{goal_id}/contributions")), json!({ "amount": -100 })).await;
    assert!(res["goal"]["achievedAt"].is_null());
    let (_, history) = c.get(&c.acct(&format!("/goals/{goal_id}/contributions"))).await;
    assert_eq!(history.as_array().unwrap().len(), 2);

    // Edit, then archive.
    let (status, goal) = c
        .patch(&c.acct(&format!("/goals/{goal_id}")), json!({ "targetAmount": 3500, "expectedReturnPct": 2.25 }))
        .await;
    assert_eq!(status, StatusCode::OK, "{goal}");
    assert_eq!(goal["targetAmount"], 3500.0);
    let (status, _) = c.patch(&c.acct(&format!("/goals/{goal_id}")), json!({ "kind": "vacation" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = c.post(&c.acct(&format!("/goals/{mac_id}/archive")), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = c.post(&c.acct(&format!("/goals/{mac_id}/archive")), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, list) = c.get(&c.acct("/goals")).await;
    assert_eq!(list["goals"].as_array().unwrap().len(), 2);
    let (_, archived) = c.get(&c.acct("/goals?archived=true")).await;
    assert_eq!(archived["goals"][0]["id"], mac_id.as_str());

    // Household view.
    let (status, hh) = c.get("/goals").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(hh["accounts"][0]["goals"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn goal_with_funding_is_created_all_or_nothing() {
    let app = TestApp::new().await;
    let c = app.register("Famiglia").await;
    let plan = active_plan(&app, &c).await;
    let risparmio = item_id(&plan, "Risparmio Revolut");

    // MacBook earmarks 40 of the 180 €/month of "Risparmio Revolut" in the create call.
    let (status, macbook) = c
        .post(
            &c.acct("/goals"),
            json!({
                "name": "MacBook Pro",
                "targetAmount": 3000,
                "funding": [{ "planItemId": risparmio, "monthlyAmount": 40 }]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{macbook}");
    assert_eq!(macbook["funding"][0]["label"], "Risparmio Revolut");
    assert_eq!(macbook["funding"][0]["monthlyAmount"], 40.0);
    // The item's own amount comes along, so the client shows "40 of 180 €/month".
    assert_eq!(macbook["funding"][0]["itemAmount"], 180.0);
    assert_eq!(macbook["projection"]["monthlyFunding"], 40.0);

    // 180 more would over-book the item: 422 and no goal at all.
    let (status, err) = c
        .post(
            &c.acct("/goals"),
            json!({
                "name": "Vacanza",
                "targetAmount": 3000,
                "funding": [{ "planItemId": risparmio, "monthlyAmount": 180 }]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{err}");
    assert_eq!(err["error"]["details"]["monthlyAmount"][0]["code"], "exceeds_item");
    assert_eq!(err["error"]["details"]["monthlyAmount"][0]["params"]["free"], 140.0);
    let (_, list) = c.get(&c.acct("/goals")).await;
    let names: Vec<&str> = list["goals"].as_array().unwrap().iter().map(|g| g["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["MacBook Pro"]);

    // An unknown plan item fails the same way; an empty list is a goal without funding.
    let (status, _) = c
        .post(
            &c.acct("/goals"),
            json!({ "name": "X", "targetAmount": 100, "funding": [{ "planItemId": Uuid::now_v7(), "monthlyAmount": 1 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, goal) = c.post(&c.acct("/goals"), json!({ "name": "Y", "targetAmount": 100, "funding": [] })).await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(goal["funding"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn deleting_a_goal_releases_its_funding_and_is_audited() {
    let app = TestApp::new().await;
    let c = app.register("Elimina").await;
    let plan = active_plan(&app, &c).await;
    let risparmio = item_id(&plan, "Risparmio Revolut");
    cash(&app, &c, 1_000.0).await;

    let (status, goal) = c
        .post(
            &c.acct("/goals"),
            json!({
                "name": "Vacanza",
                "targetAmount": 3000,
                "savedAmount": 200,
                "funding": [{ "planItemId": risparmio, "monthlyAmount": 150 }]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{goal}");
    let goal_id = goal["id"].as_str().unwrap().to_owned();
    let (status, _) =
        c.post(&c.acct(&format!("/goals/{goal_id}/contributions")), json!({ "amount": 50, "note": "Extra" })).await;
    assert_eq!(status, StatusCode::CREATED);

    // While it exists, the item has only 30 € free.
    let (status, _) = c
        .post(
            &c.acct("/goals"),
            json!({ "name": "Bici", "targetAmount": 900, "funding": [{ "planItemId": risparmio, "monthlyAmount": 180 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, body) = c.delete(&c.acct(&format!("/goals/{goal_id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, _) = c.get(&c.acct(&format!("/goals/{goal_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        goal_funding_sources::Entity::find()
            .filter(goal_funding_sources::Column::GoalId.eq(goal_id.parse::<Uuid>().unwrap()))
            .all(&app.db)
            .await
            .unwrap()
            .is_empty()
    );
    let event = audit_events::Entity::find()
        .filter(audit_events::Column::Action.eq("goal.deleted"))
        .filter(audit_events::Column::SubjectId.eq(goal_id.parse::<Uuid>().unwrap()))
        .one(&app.db)
        .await
        .unwrap()
        .expect("audit event");
    let before = event.before.unwrap();
    assert_eq!(before["goal"]["name"], "Vacanza");
    assert_eq!(before["releasedMonthly"], 150.0);
    assert_eq!(before["contributions"], 1);

    // The funding is free again: the whole item can go to another goal.
    let (status, bici) = c
        .post(
            &c.acct("/goals"),
            json!({ "name": "Bici", "targetAmount": 900, "funding": [{ "planItemId": risparmio, "monthlyAmount": 180 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{bici}");

    // Archived goals can be deleted too; a deleted goal is gone (404), and so is another account's.
    let bici_id = bici["id"].as_str().unwrap().to_owned();
    let (status, _) = c.post(&c.acct(&format!("/goals/{bici_id}/archive")), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    let other = app.register("Altro conto").await;
    let (status, _) = other.delete(&other.acct(&format!("/goals/{bici_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = c.delete(&c.acct(&format!("/goals/{bici_id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = c.delete(&c.acct(&format!("/goals/{bici_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn every_euro_has_one_goal_saved_money_stays_within_the_patrimonio() {
    let app = TestApp::new().await;
    let c = app.register("Patrimonio").await;
    cash(&app, &c, 1_000.0).await;

    let (status, a) =
        c.post(&c.acct("/goals"), json!({ "name": "Bici", "targetAmount": 900, "savedAmount": 600 })).await;
    assert_eq!(status, StatusCode::CREATED, "{a}");
    assert_eq!(a["coherence"]["earmarked"], 600.0);
    assert_eq!(a["coherence"]["wealth"], 1000.0);
    assert_eq!(a["coherence"]["freeWealth"], 400.0);
    let a_id = a["id"].as_str().unwrap().to_owned();

    // The same euro cannot be put aside for a second goal: only 400 are free.
    let (status, err) =
        c.post(&c.acct("/goals"), json!({ "name": "Viaggio", "targetAmount": 2000, "savedAmount": 500 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{err}");
    assert_eq!(err["error"]["details"]["savedAmount"][0]["code"], "exceeds_wealth", "{err}");
    let (_, list) = c.get(&c.acct("/goals")).await;
    assert_eq!(list["goals"].as_array().unwrap().len(), 1, "nothing created");

    let (status, b) =
        c.post(&c.acct("/goals"), json!({ "name": "Viaggio", "targetAmount": 2000, "savedAmount": 400 })).await;
    assert_eq!(status, StatusCode::CREATED, "{b}");
    assert_eq!(b["coherence"]["freeWealth"], 0.0);
    let b_id = b["id"].as_str().unwrap().to_owned();

    // Manual contributions follow the same rule; withdrawing frees the money for another goal.
    let (status, err) = c.post(&c.acct(&format!("/goals/{b_id}/contributions")), json!({ "amount": 1 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{err}");
    assert_eq!(err["error"]["details"]["amount"][0]["code"], "exceeds_wealth", "{err}");
    let (status, _) = c.post(&c.acct(&format!("/goals/{a_id}/contributions")), json!({ "amount": -100 })).await;
    assert_eq!(status, StatusCode::CREATED);
    let (status, res) = c.post(&c.acct(&format!("/goals/{b_id}/contributions")), json!({ "amount": 100 })).await;
    assert_eq!(status, StatusCode::CREATED, "{res}");
    assert_eq!(res["goal"]["savedAmount"], 500.0);

    // A market drop can still leave the goals above the patrimonio: the coherence check says so.
    let holding = entity::holdings::Entity::find()
        .filter(entity::holdings::Column::AccountId.eq(c.account_id))
        .one(&app.db)
        .await
        .unwrap()
        .unwrap();
    let mut am = holding.into_active_model();
    am.manual_value = Set(Some(dec!(800)));
    am.update(&app.db).await.unwrap();
    let (_, list) = c.get(&c.acct("/goals")).await;
    let warning = &list["coherence"]["warnings"][0];
    assert_eq!(warning["code"], "saved_exceeds_wealth", "{list}");
    assert_eq!(warning["excess"], 200.0);
    assert_eq!(warning["goalIds"].as_array().unwrap().len(), 2);
    assert_eq!(list["coherence"]["freeWealth"], 0.0);
}

#[tokio::test]
async fn reached_goal_is_not_late() {
    let app = TestApp::new().await;
    let c = app.register("Raggiunto").await;
    cash(&app, &c, 900.0).await;
    let (_, goal) =
        c.post(&c.acct("/goals"), json!({ "name": "Bici", "targetAmount": 900, "deadline": months_ahead(2) })).await;
    let goal_id = goal["id"].as_str().unwrap().to_owned();
    let (status, res) = c.post(&c.acct(&format!("/goals/{goal_id}/contributions")), json!({ "amount": 900 })).await;
    assert_eq!(status, StatusCode::CREATED);
    let p = &res["goal"]["projection"];
    assert_eq!(p["status"], "reached");
    assert_eq!(p["monthsLate"], 0);
    assert_eq!(p["projectedCompletion"], format!("{}-01", months_ahead(0)));

    // Reached in October 2025, deadline September 2025 long gone: still reached, on track, 0 months late, completed
    // in the month it was reached (not "now").
    let row = goals::Entity::find_by_id(goal_id.parse::<Uuid>().unwrap()).one(&app.db).await.unwrap().unwrap();
    let mut am = row.into_active_model();
    am.deadline = Set(NaiveDate::from_ymd_opt(2025, 9, 1));
    am.achieved_at = Set(Some(Utc.with_ymd_and_hms(2025, 10, 17, 10, 0, 0).unwrap().into()));
    am.update(&app.db).await.unwrap();
    let (status, goal) = c.get(&c.acct(&format!("/goals/{goal_id}"))).await;
    assert_eq!(status, StatusCode::OK);
    let p = &goal["projection"];
    assert_eq!(p["status"], "reached");
    assert_eq!(p["onTrack"], true);
    assert_eq!(p["monthsLate"], 0);
    assert_eq!(p["projectedCompletion"], "2025-10-01");
    assert_eq!(p["requiredMonthly"], 0.0);
}

#[tokio::test]
async fn goal_validation_and_access() {
    let app = TestApp::new().await;
    let c = app.register("Proprietario").await;
    let stranger = app.register("Estraneo").await;

    let (status, _) = c.post(&c.acct("/goals"), json!({ "name": "Zero", "targetAmount": 0 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) =
        c.post(&c.acct("/goals"), json!({ "name": "Passato", "targetAmount": 10, "deadline": "2020-01" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = c.post(&c.acct("/goals"), json!({ "name": "", "targetAmount": 10 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Funding without a plan: label-only sources work and the coherence check flags the missing plan.
    let (status, goal) = c.post(&c.acct("/goals"), json!({ "name": "Indipendenza", "targetAmount": 450000, "expectedReturnPct": 6, "deadline": months_ahead(300) })).await;
    assert_eq!(status, StatusCode::CREATED);
    let goal_id = goal["id"].as_str().unwrap().to_owned();
    let (_, goal) = c
        .put(
            &c.acct(&format!("/goals/{goal_id}/funding")),
            json!({ "sources": [{ "label": "FTSE All-World", "monthlyAmount": 300 }] }),
        )
        .await;
    assert_eq!(goal["projection"]["status"], "long_term");
    assert!(goal["projection"]["monthsToTarget"].as_u64().unwrap() < 600);
    let required = goal["projection"]["requiredMonthly"].as_f64().unwrap();
    assert!((630.0..660.0).contains(&required), "required {required}");
    assert_eq!(goal["coherence"]["warnings"][0]["code"], "no_active_plan");

    // Strangers see nothing.
    let (status, _) = stranger.get(&c.acct(&format!("/goals/{goal_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = stranger.get(&c.acct("/goals")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = stranger.post(&c.acct(&format!("/goals/{goal_id}/contributions")), json!({ "amount": 10 })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // And a goal id under their own account is not found either.
    let (status, _) = stranger.get(&stranger.acct(&format!("/goals/{goal_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, hh) = stranger.get("/goals").await;
    assert!(hh["accounts"][0]["goals"].as_array().unwrap().is_empty());
}
