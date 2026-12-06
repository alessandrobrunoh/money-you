//! Migration 010: the durable TOTP replay guard, per-goal links from monthly run items, wake skip reasons, the
//! model stored on each agent run, one pending wake per automation, and editing wakes and memory in place.

mod common;

use std::collections::HashMap;

use api::auth::totp;
use axum::http::{Method, StatusCode};
use chrono::{Duration, Utc};
use common::{Client, TestApp};
use entity::{asset_categories, audit_events, automations, goal_contributions, totp_factors, wakes};
use sea_orm::{ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};
use uuid::Uuid;

async fn sql(app: &TestApp, q: String) {
    app.db.execute_unprepared(&q).await.unwrap_or_else(|e| panic!("{e}: {q}"));
}

// ---------- TOTP replay guard ----------

/// The TOTP code `offset` steps away from now, and its step. Waits out the last second of a period so the server
/// checks the code in the same step it was computed for.
async fn totp_code(secret: &str, offset: i64) -> (String, i64) {
    if Utc::now().timestamp().rem_euclid(totp::PERIOD) >= totp::PERIOD - 1 {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    }
    let key = totp::decode_secret(secret).expect("base32 secret");
    let at = Utc::now().timestamp() + offset * totp::PERIOD;
    (totp::code_at(&key, at), at.div_euclid(totp::PERIOD))
}

async fn last_used_step(app: &TestApp, user_id: Uuid) -> Option<i64> {
    totp_factors::Entity::find_by_id(user_id).one(&app.db).await.unwrap().expect("factor").last_used_step
}

/// Turn two-step verification on with the code of the previous step; returns the secret.
async fn enable_totp(app: &TestApp, user: &Client<'_>) -> String {
    let (status, setup) = user.post("/auth/totp/setup", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{setup}");
    let secret = setup["secret"].as_str().unwrap().to_owned();
    let user_id: Uuid = user.me["user"]["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(last_used_step(app, user_id).await, None, "a new secret has no used step");
    let (code, step) = totp_code(&secret, -1).await;
    let (status, body) = user.post("/auth/totp/confirm", json!({ "code": code })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(last_used_step(app, user_id).await, Some(step), "the confirming step is stored");
    secret
}

#[tokio::test]
async fn totp_replay_is_refused_across_instances() {
    let app = TestApp::new().await;
    // A second instance: its own state, pool and router on the same database.
    let other_instance = TestApp::new().await;
    let user = app.register("Replay").await;
    let user_id: Uuid = user.me["user"]["id"].as_str().unwrap().parse().unwrap();
    let secret = enable_totp(&app, &user).await;

    // A code accepted by one instance is refused by the other.
    let (code, step) = totp_code(&secret, 0).await;
    let (status, _) = user.post("/auth/strong-auth", json!({ "code": code })).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(last_used_step(&app, user_id).await, Some(step));
    let (status, _) =
        other_instance.send(Method::POST, "/auth/strong-auth", Some(&user.token), Some(json!({ "code": code }))).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "replayed on another instance");

    // Two concurrent requests with one fresh code: exactly one wins.
    let (code, step) = totp_code(&secret, 1).await;
    let body = json!({ "code": code });
    let (a, b) = tokio::join!(
        app.send(Method::POST, "/auth/strong-auth", Some(&user.token), Some(body.clone())),
        other_instance.send(Method::POST, "/auth/strong-auth", Some(&user.token), Some(body.clone())),
    );
    let mut statuses = [a.0, b.0];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::NO_CONTENT, StatusCode::FORBIDDEN]);
    assert_eq!(last_used_step(&app, user_id).await, Some(step));

    // An earlier step is refused even though its code is still inside the validity window.
    let (earlier, _) = totp_code(&secret, 0).await;
    let (status, _) = user.post("/auth/strong-auth", json!({ "code": earlier })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // The database is the source of truth: a step stored by anyone blocks every code up to it.
    sql(&app, format!("UPDATE totp_factors SET last_used_step = {} WHERE user_id = '{user_id}'", step + 10)).await;
    let (code, _) = totp_code(&secret, 1).await;
    let (status, _) = user.post("/auth/strong-auth", json!({ "code": code })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Disabling and enrolling again starts from a clean factor.
    let (status, _) = user.post("/auth/totp/disable", json!({ "password": "correct horse battery" })).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    enable_totp(&app, &user).await;
}

// ---------- goal contributions from monthly run items ----------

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

/// An active plan: 1000 €/month, FTSE 44% = 440 and Risparmio 18% = 180.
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
                { "kind": "investment", "label": "FTSE All-World", "categoryId": cats["etf-core"], "pct": 44 },
                { "kind": "savings", "label": "Risparmio", "categoryId": cats["liquidita"], "pct": 18 }
            ]}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, plan) = c.post(&c.acct(&format!("/plans/{id}/submit")), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{plan}");
    plan
}

async fn contributions_of_item(app: &TestApp, item: Uuid) -> Vec<goal_contributions::Model> {
    goal_contributions::Entity::find()
        .filter(goal_contributions::Column::MonthlyRunItemId.eq(item))
        .all(&app.db)
        .await
        .unwrap()
}

#[tokio::test]
async fn every_contribution_of_a_done_item_carries_its_link() {
    let app = TestApp::new().await;
    let c = app.register("Collegamenti").await;
    let plan = active_plan(&app, &c).await;
    let ftse_plan_item = plan["items"][0]["id"].clone();
    let mut goals = Vec::new();
    for (name, monthly) in [("Giappone", 100), ("Auto", 50), ("Casa", 30)] {
        let (status, g) = c.post(&c.acct("/goals"), json!({ "name": name, "targetAmount": 5000 })).await;
        assert_eq!(status, StatusCode::CREATED, "{g}");
        let id: Uuid = g["id"].as_str().unwrap().parse().unwrap();
        let (status, body) = c
            .put(
                &c.acct(&format!("/goals/{id}/funding")),
                json!({ "sources": [{ "planItemId": ftse_plan_item, "monthlyAmount": monthly }] }),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        goals.push(id);
    }
    let (status, run) = c.get(&c.acct("/monthly-runs/current")).await;
    assert_eq!(status, StatusCode::OK, "{run}");
    let run_id = run["id"].as_str().unwrap().to_owned();
    let item: Uuid = run["items"][0]["id"].as_str().unwrap().parse().unwrap();
    let path = c.acct(&format!("/monthly-runs/{run_id}/items/{item}"));

    // Done: three goals, three rows, each linked to the item; notes carry no hidden tag.
    let (status, body) = c.patch(&path, json!({ "state": "done" })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let rows = contributions_of_item(&app, item).await;
    assert_eq!(rows.len(), 3, "{rows:?}");
    let mut credited: Vec<Uuid> = rows.iter().map(|r| r.goal_id).collect();
    credited.sort();
    let mut expected = goals.clone();
    expected.sort();
    assert_eq!(credited, expected);
    assert!(rows.iter().all(|r| !r.note.as_deref().unwrap_or_default().contains("[voce:")), "{rows:?}");
    for goal in &goals {
        let (_, list) = c.get(&c.acct(&format!("/goals/{goal}/contributions"))).await;
        assert_eq!(list[0]["monthlyRunItemId"], item.to_string(), "{list}");
        let note = list[0]["note"].as_str().unwrap();
        assert!(note.starts_with("Piano del mese ") && note.ends_with(" · FTSE All-World"), "{note}");
    }

    // Done again: idempotent.
    let (status, _) = c.patch(&path, json!({ "state": "done" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(contributions_of_item(&app, item).await.len(), 3);

    // The index refuses a second credit of the same goal for the item.
    let dup = goal_contributions::ActiveModel {
        id: Set(Uuid::now_v7()),
        goal_id: Set(goals[0]),
        day: Set(Utc::now().date_naive()),
        amount: Set(rust_decimal::Decimal::ONE),
        note: Set(None),
        created_by: Set(None),
        created_at: Set(Utc::now().into()),
        monthly_run_item_id: Set(Some(item)),
    }
    .insert(&app.db)
    .await;
    assert!(dup.is_err(), "duplicate (item, goal) accepted");

    // Undo removes all three; redo brings them back once.
    let (status, _) = c.patch(&path, json!({ "state": "todo" })).await;
    assert_eq!(status, StatusCode::OK);
    assert!(contributions_of_item(&app, item).await.is_empty());
    let (status, _) = c.patch(&path, json!({ "state": "done" })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(contributions_of_item(&app, item).await.len(), 3);
    let (_, g) = c.get(&c.acct(&format!("/goals/{}", goals[0]))).await;
    assert_eq!(g["savedAmount"].as_f64(), Some(100.0), "{g}");
}

// ---------- agent: skip reasons, run model, one pending wake per automation ----------

/// No quiet hours and room for many wakes, so tests pass at any time of day.
async fn relaxed_settings(c: &Client<'_>) {
    let (status, s) =
        c.put("/agent/settings", json!({"quietFrom": "00:00", "quietTo": "00:00", "maxWakesPerDay": 20})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
}

async fn wake_row(app: &TestApp, id: Uuid) -> wakes::Model {
    wakes::Entity::find_by_id(id).one(&app.db).await.unwrap().expect("wake")
}

/// A schedule automation at 08:00 owned by the caller, on their account.
async fn automation(app: &TestApp, c: &Client<'_>, enabled: bool) -> Uuid {
    automations::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(c.household_id),
        account_id: Set(Some(c.account_id)),
        owner_person_id: Set(c.person_id),
        name: Set("Report del mattino".into()),
        prompt: Set(String::new()),
        trigger: Set(json!({"type": "schedule", "time": "08:00"})),
        action: Set(json!({"type": "report", "kind": "morning"})),
        notify: Set(json!({})),
        enabled: Set(enabled),
        last_run_at: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap()
    .id
}

#[tokio::test]
async fn skipped_wakes_keep_their_reason() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    relaxed_settings(&mario).await;
    // Found 13 hours late: too late to run.
    let wake = Uuid::now_v7();
    sql(
        &app,
        format!(
            "INSERT INTO wakes (id, household_id, kind, label, scheduled_at, status, created_at) \
             VALUES ('{wake}', '{}', 'manual', 'In ritardo', now() - interval '13 hours', 'pending', now())",
            mario.household_id
        ),
    )
    .await;
    // Ticks of concurrent tests may claim the wake too: wait until one of them has settled it.
    for _ in 0..20 {
        api::routes::agent::jobs::run_due_wakes(&app.state).await.expect("run_due_wakes");
        if !matches!(wake_row(&app, wake).await.status.as_str(), "pending" | "running") {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    let row = wake_row(&app, wake).await;
    assert_eq!(row.status, "skipped");
    assert_eq!(row.skip_reason.as_deref(), Some("missed"));

    // In the API, and still in the audit trail.
    let from = (Utc::now() - Duration::days(1)).date_naive();
    let (status, list) = mario.get(&format!("/agent/wakes?from={from}")).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let dto = list.as_array().unwrap().iter().find(|w| w["id"] == wake.to_string()).expect("listed").clone();
    assert_eq!(dto["skipReason"], "missed");
    let event = audit_events::Entity::find()
        .filter(audit_events::Column::Action.eq("agent.wake_skipped"))
        .filter(audit_events::Column::SubjectId.eq(wake))
        .one(&app.db)
        .await
        .unwrap()
        .expect("audit event");
    assert_eq!(event.after.unwrap()["reason"], "missed");

    // Wakes that were not skipped have none.
    let at = format!("{}T12:00:00Z", (Utc::now() + Duration::days(2)).date_naive());
    let (status, w) = mario.post("/agent/wakes", json!({"label": "Dopo", "scheduledAt": at})).await;
    assert_eq!(status, StatusCode::CREATED, "{w}");
    assert!(w["skipReason"].is_null());
}

#[tokio::test]
async fn each_run_stores_its_model() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["model"], "mock");
    let id: Uuid = run["id"].as_str().unwrap().parse().unwrap();
    let row = entity::agent_runs::Entity::find_by_id(id).one(&app.db).await.unwrap().unwrap();
    assert_eq!(row.model.as_deref(), Some("mock"));
    let (_, detail) = mario.get(&format!("/agent/runs/{id}")).await;
    assert_eq!(detail["model"], "mock");

    // Runs recorded before the column fall back to the engine in use now.
    sql(&app, format!("UPDATE agent_runs SET model = NULL WHERE id = '{id}'")).await;
    let (_, detail) = mario.get(&format!("/agent/runs/{id}")).await;
    assert_eq!(detail["model"], "mock deterministico");
}

#[tokio::test]
async fn an_automation_has_at_most_one_pending_wake() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    relaxed_settings(&mario).await;
    let disabled = automation(&app, &mario, false).await;
    let day = (Utc::now() + Duration::days(2)).date_naive();

    // Through the API: the second pending wake of an automation is a conflict.
    let body = |hour: u32| json!({"label": "Report", "kind": "scheduled", "automationId": disabled, "scheduledAt": format!("{day}T{hour:02}:00:00Z")});
    let (status, first) = mario.post("/agent/wakes", body(9)).await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    let (status, err) = mario.post("/agent/wakes", body(10)).await;
    assert_eq!(status, StatusCode::CONFLICT, "{err}");
    // Once it is cancelled, another one can be planned.
    let (status, _) = mario.delete(&format!("/agent/wakes/{}", first["id"].as_str().unwrap())).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = mario.post("/agent/wakes", body(10)).await;
    assert_eq!(status, StatusCode::CREATED);

    // The database refuses a second one whoever inserts it.
    let res = app
        .db
        .execute_unprepared(&format!(
            "INSERT INTO wakes (id, household_id, automation_id, kind, label, scheduled_at, status, created_at) \
             VALUES (gen_random_uuid(), '{}', '{disabled}', 'scheduled', 'Doppia', now() + interval '3 days', \
             'pending', now())",
            mario.household_id
        ))
        .await;
    assert!(res.is_err(), "second pending wake accepted");

    // Concurrent scheduler ticks plan exactly one wake for an enabled automation.
    let enabled = automation(&app, &mario, true).await;
    let tick = || api::routes::agent::jobs::run_due_wakes(&app.state);
    let (a, b, c) = tokio::join!(tick(), tick(), tick());
    a.unwrap();
    b.unwrap();
    c.unwrap();
    let pending = wakes::Entity::find()
        .filter(wakes::Column::AutomationId.eq(enabled))
        .filter(wakes::Column::Status.eq("pending"))
        .all(&app.db)
        .await
        .unwrap();
    assert_eq!(pending.len(), 1, "{pending:?}");
}

// ---------- editing wakes and memory in place ----------

#[tokio::test]
async fn pending_wakes_can_be_moved_and_renamed() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let (status, _) = mario.put("/agent/settings", json!({"maxWakesPerDay": 2, "timezone": "UTC"})).await;
    assert_eq!(status, StatusCode::OK);
    let day = (Utc::now() + Duration::days(3)).date_naive();
    let other_day = day + Duration::days(1);
    let (status, w) =
        mario.post("/agent/wakes", json!({"label": "Ricontrolla", "scheduledAt": format!("{day}T10:00:00Z")})).await;
    assert_eq!(status, StatusCode::CREATED, "{w}");
    let id = w["id"].as_str().unwrap().to_owned();
    let path = format!("/agent/wakes/{id}");

    // Move it (also accepted as `scheduledFor`) and rename it.
    let (status, moved) = mario.patch(&path, json!({"scheduledAt": format!("{day}T15:30:00Z")})).await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["scheduledAt"], format!("{day}T15:30:00Z"));
    assert_eq!(moved["label"], "Ricontrolla");
    let (status, moved) =
        mario.patch(&path, json!({"scheduledFor": format!("{other_day}T11:00:00Z"), "label": "Ricontrolla BTC"})).await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["scheduledAt"], format!("{other_day}T11:00:00Z"));
    assert_eq!(moved["label"], "Ricontrolla BTC");
    assert_eq!(wake_row(&app, id.parse().unwrap()).await.label, "Ricontrolla BTC");

    // Same checks as creating: future, quiet hours, daily limit (the wake itself does not count).
    let (status, _) = mario.patch(&path, json!({"scheduledAt": "2020-01-01T10:00:00Z"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = mario.patch(&path, json!({"scheduledAt": format!("{other_day}T23:30:00Z")})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "quiet hours");
    for hour in [9, 10] {
        let (status, _) = mario
            .post("/agent/wakes", json!({"label": "Piena", "scheduledAt": format!("{day}T{hour:02}:00:00Z")}))
            .await;
        assert_eq!(status, StatusCode::CREATED);
    }
    let (status, _) = mario.patch(&path, json!({"scheduledAt": format!("{day}T12:00:00Z")})).await;
    assert_eq!(status, StatusCode::CONFLICT, "that day is full");
    let (status, _) = mario.patch(&path, json!({"scheduledAt": format!("{other_day}T12:00:00Z")})).await;
    assert_eq!(status, StatusCode::OK, "moving within its own day");
    let (status, _) = mario.patch(&path, json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = mario.patch(&path, json!({"label": "   "})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = mario.patch(&path, json!({"status": "done"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "unknown fields are rejected");

    // Outsiders do not see it; history cannot be edited.
    let stranger = app.register("Estraneo").await;
    let (status, _) = stranger.patch(&path, json!({"label": "Mio"})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = mario.delete(&path).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = mario.patch(&path, json!({"label": "Troppo tardi"})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let updated = audit_events::Entity::find()
        .filter(audit_events::Column::Action.eq("agent.wake_updated"))
        .filter(audit_events::Column::SubjectId.eq(id.parse::<Uuid>().unwrap()))
        .all(&app.db)
        .await
        .unwrap();
    assert_eq!(updated.len(), 3, "{updated:?}");
}

#[tokio::test]
async fn memory_entries_can_be_edited_by_whoever_may_delete_them() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let (status, mine) = mario.post("/agent/memory", json!({"kind": "preference", "text": "Report brevi"})).await;
    assert_eq!(status, StatusCode::CREATED, "{mine}");
    let mine_path = format!("/agent/memory/{}", mine["id"].as_str().unwrap());

    let (status, edited) = mario.patch(&mine_path, json!({"text": "  Report del mattino in 3 righe "})).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["text"], "Report del mattino in 3 righe");
    assert_eq!(edited["kind"], "preference");
    assert_eq!(edited["id"], mine["id"]);
    let (status, edited) = mario.patch(&mine_path, json!({"kind": "fact"})).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["kind"], "fact");
    assert_eq!(edited["text"], "Report del mattino in 3 righe");
    let (status, _) = mario.patch(&mine_path, json!({"kind": "opinion"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = mario.patch(&mine_path, json!({"text": "  "})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = mario.patch(&mine_path, json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = mario.patch(&mine_path, json!({"scope": "household"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "scope cannot be changed");

    // A household-wide entry by Bea (a plain member): Mario, the household admin, may edit it; Carlo may not.
    let bea = app.register("Bea").await;
    let carlo = app.register("Carlo").await;
    for member in [&bea, &carlo] {
        let user_id = member.me["user"]["id"].as_str().unwrap();
        sql(
            &app,
            format!(
                "INSERT INTO persons (id, household_id, user_id, display_name, initials, color, kind, household_role, \
                 created_at) VALUES (gen_random_uuid(), '{}', '{user_id}', 'Membro', 'M', 'primary', 'adult', \
                 'member', now())",
                mario.household_id
            ),
        )
        .await;
        sql(
            &app,
            format!(
                "UPDATE user_preferences SET active_household_id = '{}' WHERE user_id = '{user_id}'",
                mario.household_id
            ),
        )
        .await;
    }
    let (status, shared) = bea
        .post("/agent/memory", json!({"kind": "fact", "text": "Fondo emergenza 6.000 €", "scope": "household"}))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{shared}");
    let shared_path = format!("/agent/memory/{}", shared["id"].as_str().unwrap());
    let (status, _) = carlo.patch(&shared_path, json!({"text": "Fondo emergenza 1 €"})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, edited) = bea.patch(&shared_path, json!({"text": "Fondo emergenza 7.000 €"})).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    let (status, edited) = mario.patch(&shared_path, json!({"text": "Fondo emergenza 8.000 €"})).await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["scope"], "household");
    assert_eq!(edited["createdBy"], person_in(&app, &bea, mario.household_id).await.to_string());

    // Mario's personal entry is invisible to Bea.
    let (status, _) = bea.patch(&mine_path, json!({"text": "x"})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

/// The client's person in `household` (not the one of their own registration household).
async fn person_in(app: &TestApp, c: &Client<'_>, household: Uuid) -> Uuid {
    let user_id: Uuid = c.me["user"]["id"].as_str().unwrap().parse().unwrap();
    entity::persons::Entity::find()
        .filter(entity::persons::Column::HouseholdId.eq(household))
        .filter(entity::persons::Column::UserId.eq(user_id))
        .one(&app.db)
        .await
        .unwrap()
        .expect("person")
        .id
}
