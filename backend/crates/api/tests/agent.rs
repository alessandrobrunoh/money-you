//! Agent module: settings, runs, guardrails, automations, wakes, reports, news, memory, suggestions, chat.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{Client, TestApp};
use sea_orm::ConnectionTrait;
use serde_json::{Value, json};
use uuid::Uuid;

async fn sql(app: &TestApp, q: String) {
    app.db.execute_unprepared(&q).await.unwrap_or_else(|e| panic!("{e}: {q}"));
}

/// 3.000 € cash in "Liquidità", 1.000 € of Bitcoin in "Crypto", and an active plan targeting 50/50.
/// Returns the Bitcoin instrument id.
async fn seed_portfolio(app: &TestApp, c: &Client<'_>) -> Uuid {
    let acct = c.account_id;
    let instrument = Uuid::now_v7();
    sql(
        app,
        format!(
            "INSERT INTO instruments (id, name, ticker, kind, currency, tax_regime, created_at) \
             VALUES ('{instrument}', 'Bitcoin', 'BTC-{instrument}', 'crypto', 'EUR', 'crypto', now())"
        ),
    )
    .await;
    sql(
        app,
        format!(
            "INSERT INTO holdings (id, account_id, category_id, name, kind, balance, created_at, updated_at) \
             SELECT gen_random_uuid(), '{acct}', id, 'Conto deposito', 'cash', 3000, now(), now() \
             FROM asset_categories WHERE account_id = '{acct}' AND key = 'liquidita'"
        ),
    )
    .await;
    sql(
        app,
        format!(
            "INSERT INTO holdings (id, account_id, category_id, instrument_id, name, kind, quantity, avg_price, \
             created_at, updated_at) \
             SELECT gen_random_uuid(), '{acct}', id, '{instrument}', 'Bitcoin', 'security', 0.01, 100000, now(), now() \
             FROM asset_categories WHERE account_id = '{acct}' AND key = 'crypto'"
        ),
    )
    .await;
    let plan = Uuid::now_v7();
    sql(
        app,
        format!(
            "INSERT INTO plan_versions (id, account_id, number, name, status, created_at) \
             VALUES ('{plan}', '{acct}', 1, 'Piano', 'active', now())"
        ),
    )
    .await;
    sql(
        app,
        format!(
            "INSERT INTO allocation_targets (plan_version_id, category_id, target_pct) \
             SELECT '{plan}', id, 50 FROM asset_categories WHERE account_id = '{acct}' AND key IN ('liquidita', 'crypto')"
        ),
    )
    .await;
    instrument
}

/// Make `member` a member of `owner`'s household (active there) with a grant on `owner`'s personal account.
async fn join(app: &TestApp, owner: &Client<'_>, member: &Client<'_>, role: &str, overrides: Value) {
    let user_id = member.me["user"]["id"].as_str().unwrap();
    let person = Uuid::now_v7();
    sql(
        app,
        format!(
            "INSERT INTO persons (id, household_id, user_id, display_name, initials, color, kind, household_role, created_at) \
             VALUES ('{person}', '{}', '{user_id}', 'Membro', 'M', 'primary', 'adult', 'member', now())",
            owner.household_id
        ),
    )
    .await;
    sql(
        app,
        format!(
            "INSERT INTO account_grants (id, account_id, person_id, role, permission_overrides, status, created_at) \
             VALUES (gen_random_uuid(), '{}', '{person}', '{role}', '{overrides}'::jsonb, 'active', now())",
            owner.account_id
        ),
    )
    .await;
    sql(
        app,
        format!(
            "UPDATE user_preferences SET active_household_id = '{}' WHERE user_id = '{user_id}'",
            owner.household_id
        ),
    )
    .await;
}

fn current_month() -> String {
    Utc::now().format("%Y-%m").to_string()
}

#[tokio::test]
async fn settings_are_created_with_defaults_and_admins_update_them() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;

    let (status, s) = mario.get("/agent/settings").await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert_eq!(s["monthlyBudgetEur"], json!(5.0));
    assert_eq!(s["maxWakesPerDay"], 6);
    assert_eq!(s["quietFrom"], "22:00");
    assert_eq!(s["quietTo"], "07:00");
    assert_eq!(s["autonomy"], "propose");
    assert_eq!(s["paused"], false);

    let (status, s) =
        mario.put("/agent/settings", json!({"monthlyBudgetEur": 3, "maxWakesPerDay": 8, "quietFrom": "23:00"})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert_eq!(s["monthlyBudgetEur"], json!(3.0));
    assert_eq!(s["maxWakesPerDay"], 8);
    assert_eq!(s["quietFrom"], "23:00");
    assert_eq!(s["quietTo"], "07:00");

    let (status, _) = mario.put("/agent/settings", json!({"autonomy": "execute"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = mario.put("/agent/settings", json!({"quietTo": "7am"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // A plain member reads the household settings but cannot change them.
    let bea = app.register("Bea").await;
    join(&app, &mario, &bea, "viewer", json!({})).await;
    let (status, s) = bea.get("/agent/settings").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(s["maxWakesPerDay"], 8);
    let (status, body) = bea.put("/agent/settings", json!({"maxWakesPerDay": 20})).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
}

#[tokio::test]
async fn manual_run_records_steps_usage_and_a_rebalance_proposal() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["status"], "succeeded");
    assert_eq!(run["triggerLabel"], "Sveglia manuale");
    let steps = run["steps"].as_array().unwrap();
    assert!(steps.len() >= 4, "{run}");
    assert_eq!(steps[0]["position"], 1);
    assert!(steps[0]["detail"].as_str().unwrap().contains("totale € 4.000"), "{}", steps[0]);
    assert!(steps.iter().any(|s| s["detail"].as_str().unwrap_or("").contains("Aderenza 50%")), "{run}");
    assert_eq!(run["costEur"], json!(0.03));
    assert_eq!(run["suggestionIds"].as_array().unwrap().len(), 1);

    // Read back.
    let id = run["id"].as_str().unwrap();
    let (status, detail) = mario.get(&format!("/agent/runs/{id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(detail["steps"].as_array().unwrap().len(), steps.len());
    // The run lasts at least as long as its steps add up to.
    let steps_ms: i64 = steps.iter().map(|s| s["durationMs"].as_i64().unwrap()).sum();
    assert!(detail["durationMs"].as_i64().unwrap() >= steps_ms, "{detail}");
    // A malformed id names nothing: 404 with the usual error body, as for any unknown run.
    let (status, body) = mario.get("/agent/runs/1014").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");
    let (status, _) = mario.get(&format!("/accounts/{}/goals/not-a-uuid", mario.account_id)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, list) = mario.get("/agent/runs?limit=5").await;
    assert_eq!(list[0]["id"], id);

    // Usage for the month and the hub.
    let (status, usage) = mario.get("/agent/usage?months=3").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(usage.as_array().unwrap().len(), 3);
    let now = &usage[2];
    assert_eq!(now["month"], current_month());
    assert_eq!(now["costEur"], json!(0.03));
    assert_eq!(now["calls"], 1);

    let (status, hub) = mario.get("/agent/hub").await;
    assert_eq!(status, StatusCode::OK, "{hub}");
    assert_eq!(hub["lastRun"]["id"], id);
    assert_eq!(hub["openSuggestions"], 1);
    assert_eq!(hub["budget"]["spentEur"], json!(0.03));
    assert_eq!(hub["wakesToday"], 1);

    // The proposal is open; a second run refreshes it instead of adding another.
    let (status, _) = mario.post("/agent/runs", json!({"accountId": mario.account_id})).await;
    assert_eq!(status, StatusCode::CREATED);
    let (_, open) = mario.get("/agent/suggestions?status=open").await;
    assert_eq!(open.as_array().unwrap().len(), 1);
    assert_eq!(open[0]["kind"], "rebalance");

    // Another user cannot read the run nor run the agent on Mario's account.
    let stranger = app.register("Stranger").await;
    let (status, _) = stranger.get(&format!("/agent/runs/{id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = stranger.post("/agent/runs", json!({"accountId": mario.account_id})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn pausing_or_an_exhausted_budget_blocks_runs() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;

    let (status, s) = mario.post("/agent/pause", json!({"hours": 2})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert_eq!(s["paused"], true);
    let (_, hub) = mario.get("/agent/hub").await;
    assert_eq!(hub["status"], "paused");

    let (status, body) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");

    let (status, s) = mario.post("/agent/resume", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(s["paused"], false);
    let (status, _) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED);

    // Indefinite pause, then resume.
    let (status, s) = mario.post("/agent/pause", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(s["paused"], true);
    mario.post("/agent/resume", json!({})).await;

    // Budget: 0 € left means no run and no chat.
    mario.put("/agent/settings", json!({"monthlyBudgetEur": 0})).await;
    let (status, body) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    let (_, thread) = mario.post("/agent/threads", json!({})).await;
    let (status, _) = mario
        .post(&format!("/agent/threads/{}/messages", thread["id"].as_str().unwrap()), json!({"content": "ciao"}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn automations_validate_their_rule_and_run_through_the_engine() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let schedule = json!({"type": "schedule", "time": "07:00"});
    let cases = [
        json!({"name": "Compra", "trigger": schedule, "action": {"type": "buy", "amount": 100}}),
        json!({"name": "Ordine", "trigger": schedule, "action": {"type": "report", "kind": "morning", "execute": true}}),
        json!({"name": "Cron", "trigger": {"type": "cron", "expr": "0 7 * * *"}, "action": {"type": "notify"}}),
        json!({"name": "Ora", "trigger": {"type": "schedule", "time": "7"}, "action": {"type": "notify"}}),
        json!({"name": "Drift", "trigger": {"type": "weight_drift", "thresholdPts": 2}, "action": {"type": "notify"}}),
        json!({"name": "Canale", "trigger": schedule, "action": {"type": "notify"}, "notify": {"channel": "sms"}}),
        json!({"name": "", "trigger": schedule, "action": {"type": "notify"}}),
    ];
    for case in cases {
        let (status, body) = mario.post("/agent/automations", case.clone()).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{case} → {body}");
    }
    let (status, body) = mario
        .post(
            "/agent/automations",
            json!({"name": "Prezzo", "trigger": {"type": "price", "instrumentId": Uuid::now_v7(), "condition": "below", "value": 9800}, "action": {"type": "notify"}}),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    let (status, a) = mario
        .post(
            "/agent/automations",
            json!({
                "name": "Report settimanale",
                "accountId": mario.account_id,
                "prompt": "Ogni domenica scrivimi come va il piano",
                "trigger": {"type": "schedule", "time": "09:00", "days": ["sun"]},
                "action": {"type": "report", "kind": "weekly"},
                "notify": {"channel": "push", "maxLines": 3}
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{a}");
    assert_eq!(a["enabled"], true);
    assert_eq!(a["notify"]["quietHoursFallback"], "morning_report");
    assert_eq!(a["summary"]["when"], "dom alle 09:00");
    let id = a["id"].as_str().unwrap().to_owned();

    let (status, t) = mario.post(&format!("/agent/automations/{id}/toggle"), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(t["enabled"], false);

    let (status, body) = mario.patch(&format!("/agent/automations/{id}"), json!({"action": {"type": "sell"}})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, p) = mario.patch(&format!("/agent/automations/{id}"), json!({"name": "Settimanale"})).await;
    assert_eq!(status, StatusCode::OK, "{p}");
    assert_eq!(p["name"], "Settimanale");

    // "Prova ora": a weekly report with a prediction, and a push notification.
    let (status, run) = mario.post(&format!("/agent/automations/{id}/run"), json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["reportIds"].as_array().unwrap().len(), 1);
    let report_id = run["reportIds"][0].as_str().unwrap();

    let (_, reports) = mario.get("/agent/reports?kind=weekly").await;
    assert_eq!(reports.as_array().unwrap().len(), 1);
    assert_eq!(reports[0]["number"], 1);
    assert_eq!(reports[0]["read"], false);
    let (status, _) = mario.get("/agent/reports?kind=daily").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, report) = mario.get(&format!("/agent/reports/{report_id}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(report["predictions"].as_array().unwrap().len(), 1);
    // One body shape: the summary is a list of lines, every "Cosa fare" row has a text.
    let summary = report["body"]["summary"].as_array().unwrap();
    assert!(!summary.is_empty() && summary.iter().all(|l| l.as_str().is_some_and(|s| !s.is_empty())), "{report}");
    let actions = report["body"]["actions"].as_array().unwrap();
    assert!(actions.iter().all(|a| a["text"].as_str().is_some_and(|t| !t.is_empty())), "{report}");
    let (status, read) = mario.post(&format!("/agent/reports/{report_id}/read"), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(read["read"], true);

    // Predictions and accuracy.
    let (_, preds) = mario.get("/agent/predictions").await;
    assert_eq!(preds["accuracy"]["pending"], 1);
    assert!(preds["accuracy"]["pct"].is_null());
    let pid = preds["items"][0]["id"].as_str().unwrap();
    let (status, p) = mario.post(&format!("/agent/predictions/{pid}/outcome"), json!({"outcome": "right"})).await;
    assert_eq!(status, StatusCode::OK, "{p}");
    let (status, _) = mario.post(&format!("/agent/predictions/{pid}/outcome"), json!({"outcome": "wrong"})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, preds) = mario.get("/agent/predictions").await;
    assert_eq!(preds["accuracy"]["pct"], json!(100.0));

    let stranger = app.register("Stranger").await;
    let (status, _) = stranger.get(&format!("/agent/automations/{id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = stranger.get(&format!("/agent/reports/{report_id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _) = mario.delete(&format!("/agent/automations/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = mario.get(&format!("/agent/automations/{id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn morning_report_has_meta_and_market_returns() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;
    // Live: 4.000 € with 4.000 € paid in. Yesterday's close 3.960 € (same money in): +1,0%. An older close a week
    // ago, 3.800 €: +5,3% when it is the week's base, i.e. unless today is Monday (then the base is yesterday).
    let today = Utc::now().with_timezone(&chrono_tz::Europe::Rome).date_naive();
    let yesterday = today.pred_opt().unwrap();
    let older = today - Duration::days(8);
    for (day, total) in [(yesterday, 3960), (older, 3800)] {
        sql(
            &app,
            format!(
                "INSERT INTO portfolio_snapshots (account_id, day, total_value, net_contributions) \
                 VALUES ('{}', '{day}', {total}, 4000)",
                mario.account_id
            ),
        )
        .await;
    }
    let (status, a) = mario
        .post(
            "/agent/automations",
            json!({
                "name": "Buongiorno",
                "accountId": mario.account_id,
                "trigger": {"type": "schedule", "time": "07:00"},
                "action": {"type": "report", "kind": "morning"},
                "notify": {"channel": "report_only"}
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{a}");
    let (status, run) = mario.post(&format!("/agent/automations/{}/run", a["id"].as_str().unwrap()), json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    let (_, report) = mario.get(&format!("/agent/reports/{}", run["reportIds"][0].as_str().unwrap())).await;
    let body = &report["body"];
    let meta = body["meta"].as_str().expect("meta");
    assert!(meta.starts_with("Scritto dall'agente · ") && meta.ends_with(" s"), "{meta}");
    assert_eq!(body["yesterdayPct"], json!(1.0), "{body}");
    let monday = api::domain::performance::previous_week_end(today) == yesterday;
    assert_eq!(body["weekPct"], json!(if monday { 1.0 } else { 5.3 }), "{body}");
    assert!(body["kpis"].is_array());
}

#[tokio::test]
async fn wakes_respect_quiet_hours_and_the_daily_limit() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let day = (Utc::now() + Duration::days(2)).date_naive();

    let (status, w) = mario
        .post("/agent/wakes", json!({"label": "Ricontrolla Bitcoin", "scheduledAt": format!("{day}T16:00:00+01:00")}))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{w}");
    assert_eq!(w["status"], "pending");
    assert_eq!(w["kind"], "manual");

    let (status, body) =
        mario.post("/agent/wakes", json!({"label": "Notte", "scheduledAt": format!("{day}T23:30:00+01:00")})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, _) = mario.post("/agent/wakes", json!({"label": "Ieri", "scheduledAt": "2020-01-01T12:00:00Z"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    mario.put("/agent/settings", json!({"maxWakesPerDay": 1})).await;
    let (status, body) =
        mario.post("/agent/wakes", json!({"label": "Seconda", "scheduledAt": format!("{day}T18:30:00+01:00")})).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");

    let (status, list) = mario.get(&format!("/agent/wakes?from={day}&to={}", day + Duration::days(1))).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list.as_array().unwrap().len(), 1);

    let id = w["id"].as_str().unwrap();
    let stranger = app.register("Stranger").await;
    let (status, _) = stranger.delete(&format!("/agent/wakes/{id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = mario.delete(&format!("/agent/wakes/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = mario.delete(&format!("/agent/wakes/{id}")).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn chat_round_trip_answers_from_real_data() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, thread) = mario.post("/agent/threads", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{thread}");
    let tid = thread["id"].as_str().unwrap().to_owned();
    let path = format!("/agent/threads/{tid}/messages");

    let (status, ex) = mario.post(&path, json!({"content": "E se Bitcoin scende del 50%?"})).await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["message"]["role"], "user");
    assert_eq!(ex["reply"]["role"], "agent");
    assert_eq!(ex["reply"]["rich"]["kind"], "impact");
    assert_eq!(ex["reply"]["rich"]["amount"], json!(-500.0));
    assert_eq!(ex["reply"]["rich"]["share"], "12,5% del portafoglio");
    assert_eq!(ex["thread"]["title"], "E se Bitcoin scende del 50%?");

    let (_, ex) = mario.post(&path, json!({"content": "Ho 1.000 € da investire questo mese. Dove li metto?"})).await;
    assert_eq!(ex["reply"]["rich"]["kind"], "allocation", "{ex}");
    assert_eq!(ex["reply"]["rich"]["rows"][0]["key"], "crypto");
    assert_eq!(ex["reply"]["rich"]["rows"][0]["amount"], json!(1000.0));
    assert_eq!(ex["reply"]["rich"]["score"], "Aderenza 50 → 80");

    let (_, ex) = mario.post(&path, json!({"content": "Vendi tutto il bitcoin"})).await;
    assert!(ex["reply"]["content"].as_str().unwrap().contains("Non posso muovere denaro"));

    let (status, msgs) = mario.get(&path).await;
    assert_eq!(status, StatusCode::OK);
    let roles: Vec<&str> = msgs.as_array().unwrap().iter().map(|m| m["role"].as_str().unwrap()).collect();
    assert_eq!(roles, ["user", "agent", "user", "agent", "user", "agent"]);

    let (_, usage) = mario.get("/agent/usage?months=1").await;
    assert_eq!(usage[0]["calls"], 3);

    let (_, threads) = mario.get("/agent/threads").await;
    assert_eq!(threads.as_array().unwrap().len(), 1);
    let (status, _) = mario.post(&path, json!({"content": "   "})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let (status, _) = mario.delete(&format!("/agent/threads/{tid}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = mario.get(&path).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn chat_answers_spending_from_the_budget() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;
    let today = Utc::now().with_timezone(&chrono_tz::Europe::Rome).date_naive();
    let month = today.format("%Y-%m").to_string();
    let (status, _) = mario
        .put(&mario.acct(&format!("/budget/{month}")), json!({"expectedIncome": 3000, "variableBudget": 1000}))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, food) =
        mario.post(&mario.acct("/budget/categories"), json!({"label": "Cibo e spesa", "monthlyCap": 400})).await;
    let (_, fun) = mario.post(&mario.acct("/budget/categories"), json!({"label": "Svago", "monthlyCap": 100})).await;
    for (amount, category) in [(312, Some(&food["id"])), (150, Some(&fun["id"])), (50, None)] {
        let (status, body) = mario
            .post(
                &mario.acct("/expenses"),
                json!({"day": today, "amount": amount, "description": "Spesa", "budgetCategoryId": category}),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let (_, budget) = mario.get(&mario.acct(&format!("/budget/{month}"))).await;
    assert_eq!(budget["totalSpent"], json!(512.0));
    assert_eq!(budget["remainingBudget"], json!(488.0));

    let (_, thread) = mario.post("/agent/threads", json!({})).await;
    let path = format!("/agent/threads/{}/messages", thread["id"].as_str().unwrap());
    let (status, ex) = mario.post(&path, json!({"content": "Quanto ho speso questo mese?"})).await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    let content = ex["reply"]["content"].as_str().unwrap();
    assert!(content.contains("hai speso € 512 su un budget di € 1.000 (51%)"), "{content}");
    assert!(content.contains("restano € 488"), "{content}");
    assert!(content.contains("Cibo e spesa € 312, 78% del tetto"), "{content}");
    assert!(content.contains("Svago € 150, oltre il tetto di € 100"), "{content}");
    assert!(content.contains("Senza categoria: € 50."), "{content}");
    assert!(!content.contains("vale"), "not the portfolio value: {content}");

    // Other questions about the month still get the portfolio summary.
    let (_, ex) = mario.post(&path, json!({"content": "Come va il mese?"})).await;
    assert!(ex["reply"]["content"].as_str().unwrap().contains("vale"), "{ex}");
}

#[tokio::test]
async fn threads_are_private_to_their_person() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let (_, thread) = mario.post("/agent/threads", json!({"title": "Privata"})).await;
    let tid = thread["id"].as_str().unwrap();
    mario.post(&format!("/agent/threads/{tid}/messages"), json!({"content": "ciao"})).await;

    let bea = app.register("Bea").await;
    join(&app, &mario, &bea, "co_owner", json!({})).await;
    let stranger = app.register("Stranger").await;

    for other in [&bea, &stranger] {
        let (status, _) = other.get(&format!("/agent/threads/{tid}/messages")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = other.post(&format!("/agent/threads/{tid}/messages"), json!({"content": "ciao"})).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = other.delete(&format!("/agent/threads/{tid}")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (_, list) = other.get("/agent/threads").await;
        assert!(list.as_array().unwrap().iter().all(|t| t["id"] != tid));
    }
}

#[tokio::test]
async fn applying_a_suggestion_needs_agent_approve_and_strong_auth() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let sid = Uuid::now_v7();
    sql(
        &app,
        format!(
            "INSERT INTO suggestions (id, household_id, account_id, kind, title, status, created_at) \
             VALUES ('{sid}', '{}', '{}', 'rebalance', 'Crypto sopra target', 'open', now())",
            mario.household_id, mario.account_id
        ),
    )
    .await;

    // Bea may use the agent on the account (viewer + agent.use) but not approve.
    let bea = app.register("Bea").await;
    join(&app, &mario, &bea, "viewer", json!({"agent.use": true})).await;
    let (status, list) = bea.get("/agent/suggestions?status=open").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 1);
    let (status, body) = bea.post(&format!("/agent/suggestions/{sid}/apply"), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["message"], "agent.approve");

    // A viewer without agent.use does not even see it.
    let carlo = app.register("Carlo").await;
    join(&app, &mario, &carlo, "viewer", json!({})).await;
    let (_, list) = carlo.get("/agent/suggestions").await;
    assert!(list.as_array().unwrap().is_empty());
    let (status, _) = carlo.post(&format!("/agent/suggestions/{sid}/apply"), json!({})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let stranger = app.register("Stranger").await;
    let (status, _) = stranger.post(&format!("/agent/suggestions/{sid}/apply"), json!({})).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // The owner needs a recent strong authentication (a fresh login counts as one, so expire it first).
    sql(
        &app,
        format!(
            "UPDATE sessions SET strong_auth_at = now() - interval '1 hour' WHERE user_id = '{}'",
            mario.me["user"]["id"].as_str().unwrap()
        ),
    )
    .await;
    let (status, body) = mario.post(&format!("/agent/suggestions/{sid}/apply"), json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["message"], "strong_auth_required");
    let (status, body) = mario.post("/auth/strong-auth", json!({"password": "correct horse battery"})).await;
    assert!(status.is_success(), "{body}");
    let (status, applied) = mario.post(&format!("/agent/suggestions/{sid}/apply"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{applied}");
    assert_eq!(applied["suggestion"]["status"], "applied");
    assert!(applied["nextStep"]["link"].as_str().unwrap().starts_with("/plans/rebalance"));

    let (status, _) = mario.post(&format!("/agent/suggestions/{sid}/apply"), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = mario.post(&format!("/agent/suggestions/{sid}/ignore"), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn news_are_filtered_to_held_instruments() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let btc = seed_portfolio(&app, &mario).await;
    let other = Uuid::now_v7();
    sql(
        &app,
        format!(
            "INSERT INTO instruments (id, name, ticker, kind, currency, tax_regime, created_at) \
             VALUES ('{other}', 'Altro', 'OTH-{other}', 'stock', 'EUR', 'standard', now())"
        ),
    )
    .await;
    let (a1, a2) = (Uuid::now_v7(), Uuid::now_v7());
    sql(
        &app,
        format!(
            "INSERT INTO articles (id, title, url, publisher, published_at) VALUES \
             ('{a1}', 'Bitcoin −5% in 4 ore', 'https://example.com/{a1}', 'Reuters', now() - interval '1 hour'), \
             ('{a2}', 'Notizia su altro', 'https://example.com/{a2}', 'Sole', now())"
        ),
    )
    .await;
    sql(
        &app,
        format!(
            "INSERT INTO article_impacts (article_id, instrument_id, level, direction) VALUES \
             ('{a1}', '{btc}', 'high', 'negative'), ('{a2}', '{other}', 'high', 'neutral')"
        ),
    )
    .await;

    let (status, news) = mario.get("/agent/news").await;
    assert_eq!(status, StatusCode::OK, "{news}");
    let ids: Vec<&str> = news.as_array().unwrap().iter().map(|n| n["id"].as_str().unwrap()).collect();
    assert_eq!(ids, [a1.to_string()]);
    assert_eq!(news[0]["level"], "high");
    assert_eq!(news[0]["impacts"][0]["accounts"][0], "Personale");

    let (_, low) = mario.get("/agent/news?impact=low").await;
    assert!(low.as_array().unwrap().is_empty());
    let (status, _) = mario.get("/agent/news?impact=huge").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let stranger = app.register("Stranger").await;
    let (_, news) = stranger.get("/agent/news").await;
    assert!(news.as_array().unwrap().iter().all(|n| n["id"] != a1.to_string()));
}

#[tokio::test]
async fn memory_is_personal_or_household_wide() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let (status, mine) =
        mario.post("/agent/memory", json!({"kind": "preference", "text": "Report del mattino max 5 righe"})).await;
    assert_eq!(status, StatusCode::CREATED, "{mine}");
    assert_eq!(mine["scope"], "personal");
    assert_eq!(mine["source"], "user");
    assert_eq!(mine["createdBy"], mario.person_id.to_string());
    let (_, shared) = mario
        .post("/agent/memory", json!({"kind": "fact", "text": "Fondo emergenza 6.000 €", "scope": "household"}))
        .await;
    let (status, _) = mario.post("/agent/memory", json!({"kind": "opinion", "text": "x"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let bea = app.register("Bea").await;
    join(&app, &mario, &bea, "viewer", json!({})).await;
    let (_, list) = bea.get("/agent/memory").await;
    let ids: Vec<&str> = list.as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect();
    assert_eq!(ids, [shared["id"].as_str().unwrap()]);
    assert_eq!(list[0]["deletable"], false);

    let (status, _) = bea.delete(&format!("/agent/memory/{}", mine["id"].as_str().unwrap())).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = bea.delete(&format!("/agent/memory/{}", shared["id"].as_str().unwrap())).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _) = mario.delete(&format!("/agent/memory/{}", shared["id"].as_str().unwrap())).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, list) = mario.get("/agent/memory").await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    // Rows written before `created_by` existed carry the author in `source`; they still count as Mario's.
    let legacy = Uuid::now_v7();
    sql(
        &app,
        format!(
            "INSERT INTO memory_entries (id, household_id, person_id, kind, text, source, confidence, created_at) \
             VALUES ('{legacy}', '{}', NULL, 'fact', 'Vecchia nota', 'user:{}', 1, now())",
            mario.household_id, mario.person_id
        ),
    )
    .await;
    let (_, list) = bea.get("/agent/memory").await;
    let old = list.as_array().unwrap().iter().find(|m| m["id"] == legacy.to_string()).unwrap().clone();
    assert_eq!(old["createdBy"], mario.person_id.to_string());
    assert_eq!(old["source"], "user");
    assert_eq!(old["deletable"], false);
    let (status, _) = mario.delete(&format!("/agent/memory/{legacy}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

// ---------- v1: shared runs, time zone, snooze, scheduler, parsing ----------

async fn run_jobs(app: &TestApp) {
    api::routes::agent::jobs::run_due_wakes(&app.state).await.expect("run_due_wakes");
}

async fn wakes_of(app: &TestApp, automation_id: Uuid) -> Vec<entity::wakes::Model> {
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
    entity::wakes::Entity::find()
        .filter(entity::wakes::Column::AutomationId.eq(automation_id))
        .order_by_asc(entity::wakes::Column::ScheduledAt)
        .all(&app.db)
        .await
        .unwrap()
}

async fn skip_reason(app: &TestApp, wake_id: Uuid) -> Option<String> {
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
    entity::audit_events::Entity::find()
        .filter(entity::audit_events::Column::Action.eq("agent.wake_skipped"))
        .filter(entity::audit_events::Column::SubjectId.eq(wake_id))
        .one(&app.db)
        .await
        .unwrap()
        .and_then(|e| e.after)
        .and_then(|a| a["reason"].as_str().map(str::to_owned))
}

#[tokio::test]
async fn runs_are_shared_with_everyone_who_uses_the_agent_on_the_account() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;
    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["accountId"], mario.account_id.to_string());
    let id = run["id"].as_str().unwrap();

    // Bea is a co-owner: the run is about an account where she may use the agent.
    let bea = app.register("Bea").await;
    join(&app, &mario, &bea, "co_owner", json!({})).await;
    let (status, detail) = bea.get(&format!("/agent/runs/{id}")).await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    let (_, list) = bea.get("/agent/runs").await;
    assert!(list.as_array().unwrap().iter().any(|r| r["id"] == id), "{list}");

    // Carlo can view the account but not use the agent on it.
    let carlo = app.register("Carlo").await;
    join(&app, &mario, &carlo, "viewer", json!({})).await;
    let (status, _) = carlo.get(&format!("/agent/runs/{id}")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (_, list) = carlo.get("/agent/runs").await;
    assert!(list.as_array().unwrap().iter().all(|r| r["id"] != id));
}

#[tokio::test]
async fn the_household_time_zone_drives_quiet_hours() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let (status, s) = mario.get("/agent/settings").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(s["timezone"], "Europe/Rome");
    let (status, _) = mario.put("/agent/settings", json!({"timezone": "Mars/Olympus"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // 14:00 UTC is 15:00 in Rome (fine) but 23:00 in Tokyo (quiet hours 22–07).
    let day = (Utc::now() + Duration::days(2)).date_naive();
    let at = format!("{day}T14:00:00Z");
    let (status, w) = mario.post("/agent/wakes", json!({"label": "Roma", "scheduledAt": at})).await;
    assert_eq!(status, StatusCode::CREATED, "{w}");
    let (status, s) = mario.put("/agent/settings", json!({"timezone": "Asia/Tokyo"})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert_eq!(s["timezone"], "Asia/Tokyo");
    let (status, body) = mario.post("/agent/wakes", json!({"label": "Tokyo", "scheduledAt": at})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (_, hub) = mario.get("/agent/hub").await;
    assert_eq!(hub["timezone"], "Asia/Tokyo");

    // The scheduler judges quiet hours in the household zone too: a due wake inside them is skipped.
    let now = Utc::now();
    let from = (now - Duration::hours(1)).format("%H:%M").to_string();
    let to = (now + Duration::hours(1)).format("%H:%M").to_string();
    let (status, s) = mario.put("/agent/settings", json!({"timezone": "UTC", "quietFrom": from, "quietTo": to})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    let wake = Uuid::now_v7();
    sql(
        &app,
        format!(
            "INSERT INTO wakes (id, household_id, kind, label, scheduled_at, status, created_at) \
             VALUES ('{wake}', '{}', 'manual', 'Di notte', now() - interval '1 minute', 'pending', now())",
            mario.household_id
        ),
    )
    .await;
    run_jobs(&app).await;
    let row = {
        use sea_orm::EntityTrait;
        entity::wakes::Entity::find_by_id(wake).one(&app.db).await.unwrap().unwrap()
    };
    assert_eq!(row.status, "skipped");
    assert_eq!(skip_reason(&app, wake).await.as_deref(), Some("quiet_hours"));
    let (_, runs) = mario.get("/agent/runs").await;
    assert!(runs.as_array().unwrap().is_empty(), "{runs}");
}

#[tokio::test]
async fn snoozed_suggestions_are_not_proposed_again() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;
    let (_, run) = mario.post("/agent/runs", json!({})).await;
    let sid = run["suggestionIds"][0].as_str().unwrap().to_owned();

    let (status, _) = mario.post(&format!("/agent/suggestions/{sid}/ignore"), json!({"snooze": "week"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, s) = mario.post(&format!("/agent/suggestions/{sid}/ignore"), json!({"snooze": "month"})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert_eq!(s["status"], "ignored");
    assert!(s["ignoredUntil"].is_string(), "{s}");

    // "Non te lo ripropongo questo mese": the next run keeps quiet about rebalancing.
    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(run["suggestionIds"].as_array().unwrap().is_empty(), "{run}");
    let (_, open) = mario.get("/agent/suggestions?status=open").await;
    assert!(open.as_array().unwrap().is_empty());

    // Once the snooze is over the agent proposes it again; "forever" stops it for good.
    sql(&app, format!("UPDATE suggestions SET ignored_until = now() - interval '1 day' WHERE id = '{sid}'")).await;
    let (_, run) = mario.post("/agent/runs", json!({})).await;
    let again = run["suggestionIds"][0].as_str().expect("proposed again").to_owned();
    assert_ne!(again, sid);
    let (status, s) = mario.post(&format!("/agent/suggestions/{again}/ignore"), json!({"snooze": "forever"})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert!(s["ignoredUntil"].as_str().unwrap().starts_with("9999-"));
    let (_, run) = mario.post("/agent/runs", json!({})).await;
    assert!(run["suggestionIds"].as_array().unwrap().is_empty(), "{run}");
}

#[tokio::test]
async fn scheduled_automations_wake_once_and_plan_the_next_wake() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;
    // No quiet hours, so the test passes at any time of day.
    let (status, s) =
        mario.put("/agent/settings", json!({"quietFrom": "00:00", "quietTo": "00:00", "maxWakesPerDay": 20})).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    let (status, a) = mario
        .post(
            "/agent/automations",
            json!({
                "name": "Report del mattino",
                "accountId": mario.account_id,
                "trigger": {"type": "schedule", "time": "08:00"},
                "action": {"type": "report", "kind": "morning"}
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{a}");
    let aid: Uuid = a["id"].as_str().unwrap().parse().unwrap();

    // The scheduler plans exactly one pending wake, however often it runs.
    run_jobs(&app).await;
    run_jobs(&app).await;
    let wakes = wakes_of(&app, aid).await;
    assert_eq!(wakes.len(), 1, "{wakes:?}");
    assert_eq!(wakes[0].status, "pending");
    assert_eq!(wakes[0].kind, "scheduled");
    assert!(wakes[0].scheduled_at > Utc::now());
    let first = wakes[0].id;

    // Its time comes: two concurrent ticks run it once.
    sql(&app, format!("UPDATE wakes SET scheduled_at = now() - interval '1 minute' WHERE id = '{first}'")).await;
    tokio::join!(run_jobs(&app), run_jobs(&app));
    run_jobs(&app).await;
    let wakes = wakes_of(&app, aid).await;
    let done: Vec<_> = wakes.iter().filter(|w| w.id == first).collect();
    assert_eq!(done[0].status, "done", "{wakes:?}");
    let pending: Vec<_> = wakes.iter().filter(|w| w.status == "pending").collect();
    assert_eq!(pending.len(), 1, "{wakes:?}");
    assert!(pending[0].scheduled_at > Utc::now());

    let (_, runs) = mario.get("/agent/runs").await;
    let runs: Vec<&Value> = runs.as_array().unwrap().iter().filter(|r| r["automationId"] == aid.to_string()).collect();
    assert_eq!(runs.len(), 1, "{runs:?}");
    assert_eq!(runs[0]["status"], "succeeded");
    assert_eq!(runs[0]["triggerLabel"], "Automazione «Report del mattino»");

    // A disabled automation's due wake is skipped, not run.
    let next = pending[0].id;
    mario.post(&format!("/agent/automations/{aid}/toggle"), json!({})).await;
    sql(&app, format!("UPDATE wakes SET scheduled_at = now() - interval '1 minute' WHERE id = '{next}'")).await;
    run_jobs(&app).await;
    assert_eq!(skip_reason(&app, next).await.as_deref(), Some("automation_disabled"));

    let (status, _) = mario.delete(&format!("/agent/automations/{aid}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn sentences_become_validated_automation_drafts() {
    let app = TestApp::new().await;
    let mario = app.register("Mario").await;
    let btc = seed_portfolio(&app, &mario).await;

    let (status, d) =
        mario.post("/agent/automations/parse", json!({"text": "Ogni lunedì alle 8 mandami un report"})).await;
    assert_eq!(status, StatusCode::OK, "{d}");
    assert_eq!(d["trigger"], json!({"type": "schedule", "time": "08:00", "days": ["mon"]}));
    assert_eq!(d["action"]["type"], "report");
    assert_eq!(d["summary"]["when"], "lun alle 08:00");
    assert_eq!(d["accountId"], mario.account_id.to_string());
    assert_eq!(d["costEur"], json!(0.0));

    let (status, d) =
        mario.post("/agent/automations/parse", json!({"text": "Se bitcoin scende del 10% avvisami"})).await;
    assert_eq!(status, StatusCode::OK, "{d}");
    assert_eq!(d["trigger"]["type"], "price");
    assert_eq!(d["trigger"]["instrumentId"], btc.to_string());
    assert_eq!(d["trigger"]["condition"], "move");
    assert_eq!(d["trigger"]["value"], json!(10.0));

    let (status, d) = mario
        .post("/agent/automations/parse", json!({"text": "Se le crypto superano il 5%", "accountId": mario.account_id}))
        .await;
    assert_eq!(status, StatusCode::OK, "{d}");
    assert_eq!(d["trigger"]["type"], "weight_drift");
    assert_eq!(d["trigger"]["categoryKey"], "crypto");

    let (status, body) = mario.post("/agent/automations/parse", json!({"text": "Comprami una pizza"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, _) = mario.post("/agent/automations/parse", json!({"text": ""})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    // The draft saves as it is.
    let (status, saved) = mario
        .post(
            "/agent/automations",
            json!({
                "name": d["name"], "accountId": d["accountId"], "prompt": d["prompt"],
                "trigger": d["trigger"], "action": d["action"], "notify": d["notify"]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{saved}");
    assert_eq!(saved["trigger"], d["trigger"]);

    let stranger = app.register("Stranger").await;
    let (status, _) = stranger
        .post("/agent/automations/parse", json!({"text": "Ogni lunedì alle 8", "accountId": mario.account_id}))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
