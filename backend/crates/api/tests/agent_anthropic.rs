//! The Claude engine against a fake Messages API on 127.0.0.1 (no real network): engine selection by privacy
//! mode, anonymisation of what leaves the server, cost accounting, retries and friendly failures.
//!
//! The fake's behaviour is chosen by the API key's prefix, so tests running in parallel never interfere:
//! `ok-…` answers, `fail-500-…` always fails, `flaky-429-…` fails once with 429 then answers, `garbage-…` answers
//! with plain text instead of JSON. Every request body is recorded under its key.

mod common;

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

use axum::{
    Json, Router,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::post,
};
use common::{Client, TestApp};
use sea_orm::ConnectionTrait;
use serde_json::{Value, json};
use uuid::Uuid;

const MODEL: &str = "claude-sonnet-5-5";
/// Usage the fake reports: 10k input, 2k output, 5k cache write, 3k cache read on Sonnet 5.5 = 0,0455 €.
const COST: f64 = 0.0455;
const CHAT_REPLY: &str = "Il portafoglio è vicino al piano: per ora non serve cambiare nulla.";
const GARBAGE: &str = "Scusa, ecco la risposta senza JSON.";

fn requests() -> &'static Mutex<HashMap<String, Vec<Value>>> {
    static REQUESTS: OnceLock<Mutex<HashMap<String, Vec<Value>>>> = OnceLock::new();
    REQUESTS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn recorded(key: &str) -> Vec<Value> {
    requests().lock().map(|r| r.get(key).cloned().unwrap_or_default()).unwrap_or_default()
}

fn usage() -> Value {
    json!({
        "input_tokens": 10_000,
        "output_tokens": 2_000,
        "cache_creation_input_tokens": 5_000,
        "cache_read_input_tokens": 3_000
    })
}

fn message(text: &str) -> Value {
    json!({
        "id": "msg_fake",
        "type": "message",
        "role": "assistant",
        "model": MODEL,
        "content": [{ "type": "text", "text": text }],
        "stop_reason": "end_turn",
        "usage": usage()
    })
}

/// A valid structured answer for the task named in the second system block.
fn answer_for(body: &Value) -> Value {
    let task = body["system"][1]["text"].as_str().unwrap_or_default();
    let answer = if task.starts_with("COMPITO: chat") {
        json!({ "reply": CHAT_REPLY, "rich": null, "suggestion": null })
    } else if task.starts_with("COMPITO: giro") {
        json!({
            "steps": [
                { "title": "Ho letto il portafoglio", "detail": "Crypto sotto il target." },
                { "title": "Ho confrontato il piano", "detail": "Aderenza da migliorare." }
            ],
            "conclusion": "Conclusione scritta dal modello.",
            "report": null,
            "prediction": null,
            "suggestion": null,
            "notification": null
        })
    } else {
        json!({
            "understood": true,
            "name": "Report del lunedì",
            "triggerType": "schedule",
            "time": "08:00",
            "days": ["mon"],
            "instrument": null,
            "condition": null,
            "value": null,
            "windowHours": null,
            "thresholdPts": null,
            "categoryKey": null,
            "minImpact": null,
            "actionType": "report",
            "reportKind": "weekly",
            "maxLines": null,
            "channel": "push"
        })
    };
    message(&answer.to_string())
}

async fn messages(headers: HeaderMap, Json(body): Json<Value>) -> impl IntoResponse {
    let key = headers.get("x-api-key").and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
    let attempts = {
        let mut all = requests().lock().unwrap_or_else(|e| e.into_inner());
        let list = all.entry(key.clone()).or_default();
        list.push(body.clone());
        list.len()
    };
    let error = |status: StatusCode| {
        (status, Json(json!({ "type": "error", "error": { "type": "api_error", "message": "fake" } }))).into_response()
    };
    if headers.get("anthropic-version").is_none() {
        return error(StatusCode::BAD_REQUEST);
    }
    if key.starts_with("fail-500") {
        error(StatusCode::INTERNAL_SERVER_ERROR)
    } else if key.starts_with("flaky-429") && attempts == 1 {
        let mut res = error(StatusCode::TOO_MANY_REQUESTS);
        res.headers_mut().insert("retry-after", axum::http::HeaderValue::from_static("0"));
        res
    } else if key.starts_with("garbage") {
        Json(message(GARBAGE)).into_response()
    } else {
        Json(answer_for(&body)).into_response()
    }
}

/// Start the fake once, on its own thread and runtime (each test has its own runtime, which dies with it),
/// and point the engine at it.
fn fake() {
    static STARTED: OnceLock<()> = OnceLock::new();
    STARTED.get_or_init(|| {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind fake Anthropic");
        let addr = listener.local_addr().expect("fake address");
        listener.set_nonblocking(true).expect("nonblocking listener");
        std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("fake runtime");
            rt.block_on(async move {
                let listener = tokio::net::TcpListener::from_std(listener).expect("tokio listener");
                let app = Router::new().route("/v1/messages", post(messages));
                axum::serve(listener, app).await.expect("fake server");
            });
        });
        // SAFETY: every test calls `fake()` before doing anything else, and the other test threads wait on this
        // `OnceLock` while it runs, so nothing reads the environment concurrently.
        unsafe { std::env::set_var("ANTHROPIC_BASE_URL", format!("http://{addr}")) };
    });
}

async fn app_with_key(key: &str) -> TestApp {
    fake();
    let key = key.to_owned();
    TestApp::with_config(move |c| {
        c.ai_provider = "anthropic".into();
        c.anthropic_api_key = Some(key);
        c.ai_model = MODEL.into();
    })
    .await
}

fn key(prefix: &str) -> String {
    format!("{prefix}-{}", Uuid::now_v7())
}

async fn sql(app: &TestApp, q: String) {
    app.db.execute_unprepared(&q).await.unwrap_or_else(|e| panic!("{e}: {q}"));
}

async fn set_mode(app: &TestApp, c: &Client<'_>, mode: &str) {
    sql(
        app,
        format!(
            "UPDATE user_preferences SET ai_mode = '{mode}' WHERE user_id = '{}'",
            c.me["user"]["id"].as_str().unwrap()
        ),
    )
    .await;
}

/// 3.000 € cash and 1.000 € of Bitcoin (total 4.000 €), with a 50/50 plan. Returns the Bitcoin instrument id.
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

async fn ask(c: &Client<'_>, content: &str) -> (StatusCode, Value) {
    let (status, thread) = c.post("/agent/threads", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{thread}");
    c.post(&format!("/agent/threads/{}/messages", thread["id"].as_str().unwrap()), json!({ "content": content })).await
}

async fn month_usage(c: &Client<'_>) -> Value {
    let (status, usage) = c.get("/agent/usage?months=1").await;
    assert_eq!(status, StatusCode::OK, "{usage}");
    usage[0].clone()
}

#[tokio::test]
async fn anonymized_chat_round_trip_records_the_cost() {
    let k = key("ok");
    let app = app_with_key(&k).await;
    let mario = app.register("Mario").await;
    let btc = seed_portfolio(&app, &mario).await;
    set_mode(&app, &mario, "cloud_anonymized").await;

    let question = format!(
        "Sono Mario ({}), ho 1.000 € fermi sul conto Personale ({}). Dove li metto?",
        mario.email, mario.account_id
    );
    let (status, ex) = ask(&mario, &question).await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["reply"]["content"], CHAT_REPLY);

    let usage = month_usage(&mario).await;
    assert_eq!(usage["costEur"], json!(COST));
    assert_eq!(usage["calls"], 1);

    // What left the server: roles instead of names, percentages instead of euro, no ids, no emails.
    let sent = recorded(&k);
    assert_eq!(sent.len(), 1);
    let body = &sent[0];
    assert_eq!(body["model"], MODEL);
    assert_eq!(body["system"][1]["cache_control"]["type"], "ephemeral");
    assert_eq!(body["output_config"]["format"]["type"], "json_schema");
    let text = body.to_string();
    for secret in [
        "Mario".to_owned(),
        "Personale".to_owned(),
        mario.email.clone(),
        mario.account_id.to_string(),
        mario.household_id.to_string(),
        btc.to_string(),
        "1.000 €".to_owned(),
        "4000".to_owned(),
        "3000".to_owned(),
    ] {
        assert!(!text.contains(&secret), "`{secret}` was sent to the model: {text}");
    }
    assert!(text.contains("titolare"), "{text}");
    assert!(text.contains("25% del patrimonio"), "{text}");

    // The hub names the engine and the privacy mode in use.
    let (_, hub) = mario.get("/agent/hub").await;
    assert_eq!(hub["model"], "claude-sonnet-5-5 · cloud anonimizzato", "{hub}");
}

#[tokio::test]
async fn full_mode_sends_the_data_as_is() {
    let k = key("ok");
    let app = app_with_key(&k).await;
    let luigi = app.register("Luigi").await;
    seed_portfolio(&app, &luigi).await;
    set_mode(&app, &luigi, "cloud_full").await;

    let (status, ex) = ask(&luigi, "Ho 1.000 € sul conto: dove li metto?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    let text = recorded(&k)[0].to_string();
    assert!(text.contains("Luigi"), "{text}");
    assert!(text.contains("Personale"), "{text}");
    assert!(text.contains("1.000 €"), "{text}");
}

#[tokio::test]
async fn on_device_mode_never_calls_the_model() {
    let k = key("ok");
    let app = app_with_key(&k).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;
    set_mode(&app, &mario, "on_device").await;

    let (status, ex) = ask(&mario, "E se Bitcoin scende del 50%?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    // The deterministic engine answered (it computes the impact itself).
    assert_eq!(ex["reply"]["rich"]["kind"], "impact", "{ex}");
    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["model"], "mock", "the run stores the model that ran it");
    assert!(recorded(&k).is_empty());
}

#[tokio::test]
async fn upstream_errors_become_a_friendly_reply_and_a_failed_run() {
    let k = key("fail-500");
    let app = app_with_key(&k).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va il portafoglio?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    let content = ex["reply"]["content"].as_str().unwrap();
    assert!(content.contains("non riesco"), "{content}");
    // One retry, then give up; nothing is billed.
    assert_eq!(recorded(&k).len(), 2);
    let usage = month_usage(&mario).await;
    assert_eq!(usage["calls"], 0);
    assert_eq!(usage["costEur"], json!(0.0));

    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["status"], "failed");
    assert_eq!(run["accountId"], mario.account_id.to_string());
    assert_eq!(recorded(&k).len(), 4);
}

#[tokio::test]
async fn a_rate_limited_call_is_retried_once() {
    let k = key("flaky-429");
    let app = app_with_key(&k).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["reply"]["content"], CHAT_REPLY);
    assert_eq!(recorded(&k).len(), 2);
    assert_eq!(month_usage(&mario).await["costEur"], json!(COST));
}

#[tokio::test]
async fn an_answer_that_is_not_json_is_kept_as_text() {
    let k = key("garbage");
    let app = app_with_key(&k).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["reply"]["content"], GARBAGE);
    assert!(ex["reply"]["rich"].is_null());
}

#[tokio::test]
async fn runs_and_rule_parsing_go_through_the_model() {
    let k = key("ok");
    let app = app_with_key(&k).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["status"], "succeeded");
    assert_eq!(run["conclusion"], "Conclusione scritta dal modello.");
    assert_eq!(run["costEur"], json!(COST));
    assert_eq!(run["steps"][0]["title"], "Ho letto il portafoglio");
    assert_eq!(run["model"], "claude-sonnet-5-5", "the run stores the Claude model id");
    // The deterministic numbers stay: the rebalance proposal is still computed on the server.
    assert_eq!(run["suggestionIds"].as_array().unwrap().len(), 1, "{run}");
    let sent = recorded(&k);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0]["output_config"]["effort"], "medium");

    let (status, d) =
        mario.post("/agent/automations/parse", json!({ "text": "Il lunedì alle otto voglio il report" })).await;
    assert_eq!(status, StatusCode::OK, "{d}");
    assert_eq!(d["trigger"], json!({ "type": "schedule", "time": "08:00", "days": ["mon"] }));
    assert_eq!(d["action"], json!({ "type": "report", "kind": "weekly" }));
    assert_eq!(d["costEur"], json!(COST));
    assert_eq!(recorded(&k).len(), 2);

    let usage = month_usage(&mario).await;
    assert_eq!(usage["calls"], 2);
    assert_eq!(usage["costEur"], json!(0.091));
}
