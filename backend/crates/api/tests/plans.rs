mod common;

use std::collections::HashMap;

use axum::http::StatusCode;
use chrono::Utc;
use common::{Client, TestApp};
use entity::{asset_categories, holdings, persons};
use rust_decimal::Decimal;
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

/// Category ids of an account by key (liquidita, etf-core, tematici, crypto, trading).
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

fn targets_body(cats: &HashMap<String, Uuid>, pcts: [(&str, f64); 5]) -> Value {
    json!({ "targets": pcts.iter().map(|(k, p)| json!({ "categoryId": cats[*k], "targetPct": p })).collect::<Vec<_>>() })
}

const STANDARD_TARGETS: [(&str, f64); 5] =
    [("liquidita", 20.0), ("etf-core", 50.0), ("tematici", 10.0), ("crypto", 15.0), ("trading", 5.0)];

/// A complete draft: 1000 €/month, standard targets, three items (440 + 180 + 20 = 640 €).
async fn complete_draft(app: &TestApp, c: &Client<'_>, name: &str) -> String {
    let cats = categories(app, c.account_id).await;
    let (status, plan) = c.post(&c.acct("/plans"), json!({ "name": name, "monthlyAmount": 1000 })).await;
    assert_eq!(status, StatusCode::CREATED, "{plan}");
    let id = plan["id"].as_str().unwrap().to_owned();
    let (status, body) = c.put(&c.acct(&format!("/plans/{id}/targets")), targets_body(&cats, STANDARD_TARGETS)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = c
        .put(
            &c.acct(&format!("/plans/{id}/items")),
            json!({ "items": [
                { "kind": "investment", "label": "FTSE All-World", "categoryId": cats["etf-core"], "pct": 44, "pacDay": 2 },
                { "kind": "savings", "label": "Risparmio Revolut", "categoryId": cats["liquidita"], "pct": 18 },
                { "kind": "trading", "label": "Trading", "categoryId": cats["trading"], "amount": 20 }
            ]}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["itemsTotal"], 640.0);
    assert_eq!(body["unallocated"], 360.0);
    id
}

async fn active_plan(app: &TestApp, c: &Client<'_>) -> String {
    let id = complete_draft(app, c, "Crescita").await;
    let (status, body) = c.post(&c.acct(&format!("/plans/{id}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "active");
    id
}

/// Make `member` a person of `owner`'s household with a grant on `owner`'s personal account.
async fn add_member(app: &TestApp, owner: &Client<'_>, member: &Client<'_>, role: &str) -> Uuid {
    let person = persons::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(owner.household_id),
        user_id: Set(Some(member.me["user"]["id"].as_str().unwrap().parse().unwrap())),
        display_name: Set("Co-titolare".into()),
        initials: Set("CT".into()),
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

fn this_month() -> String {
    Utc::now().format("%Y-%m-01").to_string()
}

#[tokio::test]
async fn single_holder_draft_submit_active_then_new_version_archives_it() {
    let app = TestApp::new().await;
    let c = app.register("Papa").await;

    let v1 = complete_draft(&app, &c, "Crescita 2026").await;
    let (_, list) = c.get(&c.acct("/plans")).await;
    assert_eq!(list[0]["status"], "draft");
    assert_eq!(list[0]["number"], 1);
    assert_eq!(list[0]["itemCount"], 3);

    let (status, plan) = c.post(&c.acct(&format!("/plans/{v1}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    assert_eq!(plan["status"], "active");
    assert_eq!(plan["effectiveFrom"], this_month());
    assert_eq!(plan["approvals"].as_array().unwrap().len(), 1);
    assert_eq!(plan["approvals"][0]["decision"], "approved");
    assert!(plan["adherence"]["adherencePct"].is_number());

    // Active versions are frozen.
    let (status, _) = c.patch(&c.acct(&format!("/plans/{v1}")), json!({ "name": "x" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = c.delete(&c.acct(&format!("/plans/{v1}"))).await;
    assert_eq!(status, StatusCode::CONFLICT);

    // "Duplica come bozza": v2 copies targets and items.
    let (status, v2) = c.post(&c.acct("/plans"), json!({ "basedOnId": v1, "name": "Globale 2027" })).await;
    assert_eq!(status, StatusCode::CREATED, "{v2}");
    assert_eq!(v2["number"], 2);
    assert_eq!(v2["monthlyAmount"], 1000.0);
    assert_eq!(v2["items"].as_array().unwrap().len(), 3);
    assert_eq!(v2["targetsTotal"], 100.0);
    let v2_id = v2["id"].as_str().unwrap().to_owned();

    // Edit the draft and diff it against the active version.
    let (status, body) =
        c.patch(&c.acct(&format!("/plans/{v2_id}")), json!({ "monthlyAmount": 1200, "note": "più Nasdaq" })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let items: Vec<Value> = v2["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["label"] != "Trading")
        .map(|i| json!({ "id": i["id"], "kind": i["kind"], "label": i["label"], "categoryId": i["categoryId"], "pct": i["pct"] }))
        .chain([json!({ "kind": "investment", "label": "Nasdaq 100", "pct": 10 })])
        .collect();
    let (status, body) = c.put(&c.acct(&format!("/plans/{v2_id}/items")), json!({ "items": items })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, diff) = c.get(&c.acct(&format!("/plans/{v2_id}/diff"))).await;
    assert_eq!(status, StatusCode::OK, "{diff}");
    assert_eq!(diff["against"]["id"], v1.as_str());
    assert_eq!(diff["added"][0]["label"], "Nasdaq 100");
    assert_eq!(diff["removed"][0]["label"], "Trading");
    // Same pct of a larger monthly amount: 44% of 1200 vs 1000.
    let ftse = diff["changed"].as_array().unwrap().iter().find(|c| c["after"]["label"] == "FTSE All-World").unwrap();
    assert_eq!(ftse["amountDelta"], 88.0);
    assert!(diff["targets"].as_array().unwrap().is_empty());

    let (status, body) = c.post(&c.acct(&format!("/plans/{v2_id}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "active");

    let (_, list) = c.get(&c.acct("/plans")).await;
    assert_eq!(list[0]["status"], "active");
    assert_eq!(list[1]["status"], "archived");
    assert!(list[1]["effectiveTo"].is_string());

    // Drafts can be deleted.
    let (_, v3) = c.post(&c.acct("/plans"), json!({})).await;
    assert_eq!(v3["name"], "Piano v3");
    let (status, _) = c.delete(&c.acct(&format!("/plans/{}", v3["id"].as_str().unwrap()))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn version_history_shows_who_and_when_and_restores_an_old_version() {
    let app = TestApp::new().await;
    let c = app.register("Papa").await;

    let v1 = active_plan(&app, &c).await;
    let (_, v2) = c.post(&c.acct("/plans"), json!({ "basedOnId": v1 })).await;
    let v2 = v2["id"].as_str().unwrap().to_owned();
    let (status, body) = c.patch(&c.acct(&format!("/plans/{v2}")), json!({ "monthlyAmount": 1500 })).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // The draft is listed with its creator and no decision yet.
    let (_, list) = c.get(&c.acct("/plans")).await;
    assert_eq!(list[0]["status"], "draft");
    assert_eq!(list[0]["creator"]["id"], c.person_id.to_string());
    assert!(list[0]["approvedAt"].is_null());
    let (status, body) = c.post(&c.acct(&format!("/plans/{v2}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // Both versions went into force: each one says when it was approved.
    let (_, list) = c.get(&c.acct("/plans")).await;
    assert_eq!(list.as_array().unwrap().len(), 2);
    assert_eq!(list[1]["status"], "archived");
    assert_eq!(list[1]["creator"]["id"], c.person_id.to_string());
    assert!(list[0]["approvedAt"].is_string() && list[1]["approvedAt"].is_string());
    assert!(list[1]["rejectedAt"].is_null());

    // Any version diffs against the one before it, even once archived.
    let (status, diff) = c.get(&c.acct(&format!("/plans/{v2}/diff?against={v1}"))).await;
    assert_eq!(status, StatusCode::OK, "{diff}");
    assert_eq!(diff["against"]["id"], v1.as_str());
    assert!(diff["added"].as_array().unwrap().is_empty());
    assert_eq!(diff["changed"].as_array().unwrap().len(), 2, "pct items follow the monthly amount: {diff}");

    // "Ripristina come bozza": the archived version becomes the next draft, unchanged.
    let (status, v3) = c.post(&c.acct("/plans"), json!({ "basedOnId": v1 })).await;
    assert_eq!(status, StatusCode::CREATED, "{v3}");
    assert_eq!(v3["number"], 3);
    assert_eq!(v3["status"], "draft");
    assert_eq!(v3["monthlyAmount"], 1000.0);
    assert_eq!(v3["items"].as_array().unwrap().len(), 3);
}

#[tokio::test]
async fn future_effective_month_is_scheduled() {
    let app = TestApp::new().await;
    let c = app.register("Pianificatore").await;
    let id = complete_draft(&app, &c, "Dal mese prossimo").await;
    let next = api::domain::month::add(api::domain::month::current(), 1);
    let (status, _) =
        c.patch(&c.acct(&format!("/plans/{id}")), json!({ "effectiveFrom": next.format("%Y-%m").to_string() })).await;
    assert_eq!(status, StatusCode::OK);
    let (_, body) = c.post(&c.acct(&format!("/plans/{id}/submit")), json!({})).await;
    assert_eq!(body["status"], "scheduled");
    assert_eq!(body["effectiveFrom"], next.to_string());
}

#[tokio::test]
async fn two_holders_need_both_approvals_and_the_previous_version_is_archived() {
    let app = TestApp::new().await;
    let papa = app.register("Papa").await;
    let mamma = app.register("Mamma").await;
    let viewer = app.register("Nonno").await;
    let stranger = app.register("Estraneo").await;

    let v1 = active_plan(&app, &papa).await;
    let mamma_person = add_member(&app, &papa, &mamma, "co_owner").await;
    add_member(&app, &papa, &viewer, "viewer").await;

    let (_, v2) = papa.post(&papa.acct("/plans"), json!({ "basedOnId": v1, "name": "v4" })).await;
    let v2 = v2["id"].as_str().unwrap().to_owned();
    let (status, body) = papa.post(&papa.acct(&format!("/plans/{v2}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "pending_approval");
    assert_eq!(body["approvals"].as_array().unwrap().len(), 2);
    assert_eq!(body["approvedCount"], 1);
    let pending = body["approvals"].as_array().unwrap().iter().find(|a| a["decision"] == "pending").unwrap();
    assert_eq!(pending["personId"], mamma_person.to_string());

    // The submitter already signed; a viewer is not an approver; strangers do not see the account.
    let (status, body) = papa.post(&papa.acct(&format!("/plans/{v2}/approve")), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], "Hai già approvato questo piano");
    let (status, body) = viewer.post(&papa.acct(&format!("/plans/{v2}/approve")), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["message"], "plan.approve");
    let (status, body) = viewer.post(&papa.acct("/plans"), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["message"], "plan.edit");
    let (status, _) = viewer.get(&papa.acct(&format!("/plans/{v2}"))).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = stranger.get(&papa.acct("/plans")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = stranger.get(&papa.acct(&format!("/plans/{v2}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // A plan id of another account is not found there either.
    let (status, _) = stranger.get(&stranger.acct(&format!("/plans/{v2}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Still pending: v1 stays active.
    let (_, list) = papa.get(&papa.acct("/plans")).await;
    assert_eq!(list[1]["status"], "active");

    // The list says who proposed it and who still has to sign, without a detail call.
    let row = &list[0];
    assert_eq!(row["submitter"]["id"], papa.person_id.to_string());
    assert!(row["submitter"]["displayName"].as_str().is_some_and(|n| !n.is_empty()));
    let approvals = &row["approvals"];
    assert_eq!(approvals["total"], 2);
    assert_eq!(approvals["approved"][0]["id"], papa.person_id.to_string());
    assert_eq!(approvals["pending"][0]["id"], mamma_person.to_string());
    assert_eq!(approvals["pending"][0]["displayName"], "Co-titolare");
    assert!(approvals["rejected"].as_array().unwrap().is_empty());
    assert_eq!(approvals["awaitingMe"], false, "the submitter already signed");
    let (_, list) = mamma.get(&papa.acct("/plans")).await;
    assert_eq!(list[0]["approvals"]["awaitingMe"], true);
    let (_, list) = viewer.get(&papa.acct("/plans")).await;
    assert_eq!(list[0]["approvals"]["awaitingMe"], false, "a viewer does not sign");
    assert_eq!(list[1]["approvals"]["awaitingMe"], false);
    let (_, detail) = mamma.get(&papa.acct(&format!("/plans/{v2}"))).await;
    assert_eq!(detail["submitter"]["id"], papa.person_id.to_string());
    assert_eq!(detail["submittedBy"], papa.person_id.to_string());

    let (status, body) =
        mamma.post(&papa.acct(&format!("/plans/{v2}/approve")), json!({ "comment": "ok per me" })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "active");
    assert_eq!(body["approvedCount"], 2);

    let (_, list) = papa.get(&papa.acct("/plans")).await;
    assert_eq!(list[0]["id"], v2.as_str());
    assert_eq!(list[0]["status"], "active");
    assert_eq!(list[1]["id"], v1.as_str());
    assert_eq!(list[1]["status"], "archived");

    // Approving a version that is no longer pending is a conflict.
    let (status, body) = mamma.post(&papa.acct(&format!("/plans/{v2}/approve")), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], "Il piano è attivo: non è in attesa di approvazione");

    // A rejection ends the next round; a withdrawal is only for the submitter.
    let (_, v3) = papa.post(&papa.acct("/plans"), json!({ "basedOnId": v2 })).await;
    let v3 = v3["id"].as_str().unwrap().to_owned();
    papa.post(&papa.acct(&format!("/plans/{v3}/submit")), json!({})).await;
    let (status, body) = mamma.post(&papa.acct(&format!("/plans/{v3}/withdraw")), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["message"], "not_the_submitter");
    let (status, body) = mamma.post(&papa.acct(&format!("/plans/{v3}/reject")), json!({ "comment": "no" })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "rejected");

    let (_, v4) = papa.post(&papa.acct("/plans"), json!({ "basedOnId": v2 })).await;
    let v4 = v4["id"].as_str().unwrap().to_owned();
    papa.post(&papa.acct(&format!("/plans/{v4}/submit")), json!({})).await;
    let (status, body) = papa.post(&papa.acct(&format!("/plans/{v4}/withdraw")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "withdrawn");
}

#[tokio::test]
async fn invalid_targets_and_items_are_rejected() {
    let app = TestApp::new().await;
    let c = app.register("Validatore").await;
    let cats = categories(&app, c.account_id).await;
    let (_, plan) = c.post(&c.acct("/plans"), json!({ "monthlyAmount": 500 })).await;
    let id = plan["id"].as_str().unwrap().to_owned();

    // Submitting an empty draft fails.
    let (status, _) = c.post(&c.acct(&format!("/plans/{id}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Sum ≠ 100.
    let wrong = [("liquidita", 20.0), ("etf-core", 50.0), ("tematici", 10.0), ("crypto", 15.0), ("trading", 4.0)];
    let (status, body) = c.put(&c.acct(&format!("/plans/{id}/targets")), targets_body(&cats, wrong)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    // A missing category.
    let (status, _) = c
        .put(
            &c.acct(&format!("/plans/{id}/targets")),
            json!({ "targets": [{ "categoryId": cats["etf-core"], "targetPct": 100 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    // A category of another account.
    let other = app.register("Altro").await;
    let other_cats = categories(&app, other.account_id).await;
    let mut body = targets_body(&cats, STANDARD_TARGETS);
    body["targets"][0]["categoryId"] = json!(other_cats["liquidita"]);
    let (status, _) = c.put(&c.acct(&format!("/plans/{id}/targets")), body).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Items beyond the monthly amount (300 fixed + 50% of 500 = 550 > 500).
    let (status, _) = c
        .put(
            &c.acct(&format!("/plans/{id}/items")),
            json!({ "items": [
                { "kind": "investment", "label": "ETF", "amount": 300 },
                { "kind": "savings", "label": "Risparmio", "pct": 50 }
            ]}),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    // Both pct and amount, or an unknown kind.
    let (status, _) = c
        .put(
            &c.acct(&format!("/plans/{id}/items")),
            json!({ "items": [{ "kind": "investment", "label": "ETF", "amount": 10, "pct": 2 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = c
        .put(
            &c.acct(&format!("/plans/{id}/items")),
            json!({ "items": [{ "kind": "lottery", "label": "x", "amount": 1 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Lowering the monthly amount below the items total is rejected too.
    let (status, _) = c
        .put(
            &c.acct(&format!("/plans/{id}/items")),
            json!({ "items": [{ "kind": "investment", "label": "ETF", "amount": 400 }] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = c.patch(&c.acct(&format!("/plans/{id}")), json!({ "monthlyAmount": 300 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn monthly_run_is_frozen_from_the_active_plan_and_tracks_progress() {
    let app = TestApp::new().await;
    let c = app.register("Mensile").await;

    // No active plan yet.
    let (status, _) = c.get(&c.acct("/monthly-runs/current")).await;
    assert_eq!(status, StatusCode::CONFLICT);

    active_plan(&app, &c).await;
    let (status, run) = c.get(&c.acct("/monthly-runs/current")).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    let month = Utc::now().format("%Y-%m").to_string();
    assert_eq!(run["month"], month);
    assert_eq!(run["status"], "open");
    assert_eq!(run["totalAmount"], 640.0);
    let items = run["items"].as_array().unwrap();
    assert_eq!(items.len(), 3);
    assert_eq!(items[0]["amount"], 440.0);
    assert_eq!(items[0]["dueDay"], 2);
    assert_eq!(run["progress"]["planned"], 640.0);
    assert_eq!(run["progress"]["pct"], 0.0);
    let run_id = run["id"].as_str().unwrap().to_owned();
    let ftse = items[0]["id"].as_str().unwrap().to_owned();
    let trading = items[2]["id"].as_str().unwrap().to_owned();

    // Opening again returns the same run.
    let (_, again) = c.get(&c.acct("/monthly-runs/current")).await;
    assert_eq!(again["id"], run_id.as_str());

    let (status, run) =
        c.patch(&c.acct(&format!("/monthly-runs/{run_id}/items/{ftse}")), json!({ "state": "done" })).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    assert_eq!(run["items"][0]["state"], "done");
    assert!(run["items"][0]["doneAt"].is_string());
    assert_eq!(run["progress"]["done"], 440.0);
    assert_eq!(run["progress"]["pct"], 69.0);
    assert_eq!(run["progress"]["itemsDone"], 1);

    let (_, run) =
        c.patch(&c.acct(&format!("/monthly-runs/{run_id}/items/{trading}")), json!({ "state": "skipped" })).await;
    assert_eq!(run["progress"]["planned"], 620.0);
    let (_, run) =
        c.patch(&c.acct(&format!("/monthly-runs/{run_id}/items/{ftse}")), json!({ "state": "paused" })).await;
    assert!(run["items"][0]["doneAt"].is_null());
    // A paused item is on hold: it leaves what is planned for the month, and the month cannot be completed.
    assert_eq!(run["progress"]["planned"], 180.0);
    assert_eq!(run["progress"]["paused"], 440.0);
    assert_eq!(run["progress"]["done"], 0.0);
    assert_eq!(run["progress"]["itemsTotal"], 1);
    assert_eq!(run["progress"]["completed"], false);
    let (status, _) =
        c.patch(&c.acct(&format!("/monthly-runs/{run_id}/items/{ftse}")), json!({ "state": "maybe" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // A manual one-off item.
    let (status, run) = c
        .post(
            &c.acct(&format!("/monthly-runs/{run_id}/items")),
            json!({ "label": "Regalo Ethan", "kind": "savings", "amount": 50 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["items"].as_array().unwrap().len(), 4);
    assert_eq!(run["items"][3]["source"], "manual");
    assert_eq!(run["totalAmount"], 690.0);

    // By month, then close.
    let (status, by_month) = c.get(&c.acct(&format!("/monthly-runs/{month}"))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(by_month["id"], run_id.as_str());
    let (status, _) = c.get(&c.acct("/monthly-runs/1999-01")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, run) = c.post(&c.acct(&format!("/monthly-runs/{run_id}/close")), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(run["status"], "closed");
    let (status, _) =
        c.patch(&c.acct(&format!("/monthly-runs/{run_id}/items/{ftse}")), json!({ "state": "done" })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, list) = c.get(&c.acct("/monthly-runs")).await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    // Another account's run is not reachable through this one.
    let other = app.register("Altro mese").await;
    let (status, _) = other.get(&c.acct(&format!("/monthly-runs/{run_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = other.get(&other.acct(&format!("/monthly-runs/{run_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn skip_remaining_skips_what_is_not_done_and_patch_undoes_it() {
    let app = TestApp::new().await;
    let c = app.register("Salta mese").await;
    active_plan(&app, &c).await;
    let (_, run) = c.get(&c.acct("/monthly-runs/current")).await;
    let run_id = run["id"].as_str().unwrap().to_owned();
    let ids: Vec<String> = run["items"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap().into()).collect();
    let item = |id: &str| c.acct(&format!("/monthly-runs/{run_id}/items/{id}"));
    // FTSE done, Risparmio todo, Trading paused.
    c.patch(&item(&ids[0]), json!({ "state": "done" })).await;
    let (_, run) = c.patch(&item(&ids[2]), json!({ "state": "paused" })).await;
    assert_eq!(run["progress"]["planned"], 620.0);

    let skip = c.acct(&format!("/monthly-runs/{run_id}/skip-remaining"));
    let (status, run) = c.post(&skip, json!({})).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    let states: Vec<&str> = run["items"].as_array().unwrap().iter().map(|i| i["state"].as_str().unwrap()).collect();
    assert_eq!(states, ["done", "skipped", "skipped"]);
    assert_eq!(run["progress"]["planned"], 440.0);
    assert_eq!(run["progress"]["skipped"], 200.0);
    assert_eq!(run["progress"]["paused"], 0.0);
    assert_eq!(run["progress"]["pct"], 100.0);
    assert_eq!(run["progress"]["completed"], false);
    // Nothing left to skip: a no-op, by month key too.
    let month = run["month"].as_str().unwrap().to_owned();
    let (status, again) = c.post(&c.acct(&format!("/monthly-runs/{month}/skip-remaining")), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["progress"], run["progress"]);

    // "Annulla": each item goes back to its previous state with the item PATCH.
    c.patch(&item(&ids[1]), json!({ "state": "todo" })).await;
    let (status, run) = c.patch(&item(&ids[2]), json!({ "state": "paused" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(run["progress"]["planned"], 620.0);
    assert_eq!(run["progress"]["skipped"], 0.0);

    // Not for another account, nor on a closed month.
    let other = app.register("Altro salto").await;
    let (status, _) = other.post(&skip, json!({})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    c.post(&c.acct(&format!("/monthly-runs/{run_id}/close")), json!({})).await;
    let (status, _) = c.post(&skip, json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

async fn cash(app: &TestApp, account_id: Uuid, category_id: Uuid, balance: i64) {
    holdings::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        platform_id: Set(None),
        connection_id: Set(None),
        instrument_id: Set(None),
        category_id: Set(category_id),
        name: Set("Saldo".into()),
        location: Set(String::new()),
        kind: Set("cash".into()),
        quantity: Set(None),
        avg_price: Set(None),
        balance: Set(Some(Decimal::from(balance))),
        manual_value: Set(None),
        interest_rate: Set(None),
        closed_at: Set(None),
        created_at: Set(Utc::now().into()),
        updated_at: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
}

#[tokio::test]
async fn rebalance_preview_and_apply() {
    let app = TestApp::new().await;
    let c = app.register("Ribilancia").await;
    let cats = categories(&app, c.account_id).await;

    let (status, _) = c.post(&c.acct("/rebalance/preview"), json!({ "amount": 1000, "mode": "contributions" })).await;
    assert_eq!(status, StatusCode::CONFLICT, "no active plan yet");
    active_plan(&app, &c).await;

    // 9000 € today: 2000 / 4000 / 1000 / 1500 / 500 against 20 / 50 / 10 / 15 / 5.
    for (key, value) in
        [("liquidita", 2000), ("etf-core", 4000), ("tematici", 1000), ("crypto", 1500), ("trading", 500)]
    {
        cash(&app, c.account_id, cats[key], value).await;
    }

    // Buy only: the 1000 € land on ETF core, the only category below target at 10000 €.
    let (status, p) = c.post(&c.acct("/rebalance/preview"), json!({ "amount": 1000, "mode": "contributions" })).await;
    assert_eq!(status, StatusCode::OK, "{p}");
    assert_eq!(p["totalBefore"], 9000.0);
    assert_eq!(p["totalAfter"], 10000.0);
    assert_eq!(p["adherenceBefore"], 88.9);
    assert_eq!(p["adherenceAfter"], 100.0);
    assert_eq!(p["sold"], 0.0);
    assert_eq!(p["moves"].as_array().unwrap().len(), 1);
    assert_eq!(p["moves"][0]["categoryId"], cats["etf-core"].to_string());
    assert_eq!(p["moves"][0]["side"], "buy");
    assert_eq!(p["moves"][0]["amount"], 1000.0);
    let etf = p["categories"].as_array().unwrap().iter().find(|c| c["key"] == "etf-core").unwrap();
    assert_eq!(etf["current"], 4000.0);
    assert_eq!(etf["after"], 5000.0);
    assert_eq!(etf["afterPct"], 50.0);

    // Full with no new money: sell 500 from the over-weight categories to buy 500 of ETF core.
    let (_, p) = c.post(&c.acct("/rebalance/preview"), json!({ "amount": 0, "mode": "full" })).await;
    assert_eq!(p["bought"], 500.0);
    assert_eq!(p["sold"], 500.0);
    let by_key: HashMap<String, &Value> =
        p["categories"].as_array().unwrap().iter().map(|c| (c["key"].as_str().unwrap().to_owned(), c)).collect();
    assert_eq!(by_key["etf-core"]["buy"], 500.0);
    assert_eq!(by_key["liquidita"]["sell"], 200.0);
    assert_eq!(by_key["tematici"]["sell"], 100.0);
    assert_eq!(by_key["crypto"]["sell"], 150.0);
    assert_eq!(by_key["trading"]["sell"], 50.0);
    assert_eq!(p["adherenceAfter"], 100.0);

    // Bad input.
    let (status, _) = c.post(&c.acct("/rebalance/preview"), json!({ "amount": -1, "mode": "full" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = c.post(&c.acct("/rebalance/preview"), json!({ "amount": 1, "mode": "yolo" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // Apply: the moves become rebalance items of the current month, replacing the plan items still to do.
    let (status, applied) = c
        .post(&c.acct("/rebalance/apply"), json!({ "amount": 1000, "mode": "contributions", "replacePlanItems": true }))
        .await;
    assert_eq!(status, StatusCode::OK, "{applied}");
    let items = applied["run"]["items"].as_array().unwrap();
    let reb: Vec<&Value> = items.iter().filter(|i| i["source"] == "rebalance").collect();
    assert_eq!(reb.len(), 1);
    assert_eq!(reb[0]["kind"], "rebalance");
    assert_eq!(reb[0]["label"], "Compra ETF core");
    assert_eq!(reb[0]["amount"], 1000.0);
    assert!(items.iter().filter(|i| i["source"] == "plan").all(|i| i["state"] == "skipped"));
    assert_eq!(applied["run"]["progress"]["planned"], 1000.0);

    // Re-applying replaces the earlier moves instead of duplicating them.
    let (_, applied) = c.post(&c.acct("/rebalance/apply"), json!({ "amount": 0, "mode": "full" })).await;
    let reb = applied["run"]["items"].as_array().unwrap().iter().filter(|i| i["source"] == "rebalance").count();
    assert_eq!(reb, 5);
}
