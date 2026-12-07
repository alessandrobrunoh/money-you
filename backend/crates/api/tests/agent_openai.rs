//! The OpenAI-compatible engine against a fake Chat Completions API on 127.0.0.1 (no real network): engine
//! selection by privacy mode, anonymisation of what leaves the server, cost accounting, retries, servers without
//! tool support and friendly failures.
//!
//! Each test points `AI_API_URL` at its own path on the fake, `http://{fake}/{scenario}-{uuid}/v1/`, so tests
//! running in parallel never interfere and nothing touches the process environment. The scenario prefix picks the
//! fake's behaviour: `ok-…` answers with a tool call, `fail-500-…` always fails, `flaky-429-…` fails once with 429
//! then answers, `garbage-…` answers with plain text, `notools-…` rejects `tools` with a 400 and answers in
//! `content` without them, `ignore-…` ignores the tools and answers with JSON in `content`. Every request is
//! recorded under its path with its `Authorization` header.

mod common;

use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Mutex, OnceLock},
};

use axum::{
    Json, Router,
    extract::Path,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::post,
};
use common::{Client, TestApp};
use rust_decimal::{Decimal, dec};
use sea_orm::ConnectionTrait;
use serde_json::{Value, json};
use uuid::Uuid;

const MODEL: &str = "gpt-test-mini";
/// Usage the fake reports (10k prompt, 2k completion) at 2 $ / 10 $ per million: 0,04 $ × 0,86 = 0,0344 €.
const COST: f64 = 0.0344;
const PRICE_INPUT: Decimal = dec!(2);
const PRICE_OUTPUT: Decimal = dec!(10);
const CHAT_REPLY: &str = "Il portafoglio è vicino al piano: per ora non serve cambiare nulla.";
const GARBAGE: &str = "Scusa, ecco la risposta senza JSON.";

/// One request as the fake saw it.
#[derive(Clone, Debug)]
struct Seen {
    body: Value,
    auth: Option<String>,
}

fn requests() -> &'static Mutex<HashMap<String, Vec<Seen>>> {
    static REQUESTS: OnceLock<Mutex<HashMap<String, Vec<Seen>>>> = OnceLock::new();
    REQUESTS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn recorded(scenario: &str) -> Vec<Seen> {
    requests().lock().map(|r| r.get(scenario).cloned().unwrap_or_default()).unwrap_or_default()
}

fn completion(message: Value, finish: &str) -> Value {
    json!({
        "id": "chatcmpl-fake",
        "object": "chat.completion",
        "model": MODEL,
        "choices": [{ "index": 0, "message": message, "finish_reason": finish }],
        "usage": { "prompt_tokens": 10_000, "completion_tokens": 2_000, "total_tokens": 12_000 }
    })
}

/// A valid structured answer for the task named in the system message.
fn answer_for(body: &Value) -> Value {
    let system = body["messages"][0]["content"].as_str().unwrap_or_default();
    if system.contains("COMPITO: chat") {
        json!({ "reply": CHAT_REPLY, "rich": null, "suggestion": null })
    } else if system.contains("COMPITO: giro") {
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
    }
}

fn tool_call(body: &Value) -> Value {
    completion(
        json!({
            "role": "assistant",
            "content": null,
            "tool_calls": [{
                "id": "call_1",
                "type": "function",
                "function": { "name": "answer", "arguments": answer_for(body).to_string() }
            }]
        }),
        "tool_calls",
    )
}

fn text(content: &str) -> Value {
    completion(json!({ "role": "assistant", "content": content }), "stop")
}

async fn chat_completions(
    Path(scenario): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).map(str::to_owned);
    let attempts = {
        let mut all = requests().lock().unwrap_or_else(|e| e.into_inner());
        let list = all.entry(scenario.clone()).or_default();
        list.push(Seen { body: body.clone(), auth });
        list.len()
    };
    let error = |status: StatusCode, message: &str| {
        (status, Json(json!({ "error": { "message": message, "type": "invalid_request_error" } }))).into_response()
    };
    let has_tools = body.get("tools").is_some();
    if scenario.starts_with("fail-500") {
        error(StatusCode::INTERNAL_SERVER_ERROR, "fake")
    } else if scenario.starts_with("flaky-429") && attempts == 1 {
        let mut res = error(StatusCode::TOO_MANY_REQUESTS, "slow down");
        res.headers_mut().insert("retry-after", axum::http::HeaderValue::from_static("0"));
        res
    } else if scenario.starts_with("garbage") {
        Json(text(GARBAGE)).into_response()
    } else if scenario.starts_with("notools") && has_tools {
        error(StatusCode::BAD_REQUEST, "registry.ollama.ai/library/fake does not support tools")
    } else if scenario.starts_with("notools") || scenario.starts_with("ignore") {
        Json(text(&answer_for(&body).to_string())).into_response()
    } else {
        Json(tool_call(&body)).into_response()
    }
}

/// Start the fake once, on its own thread and runtime (each test has its own runtime, which dies with it).
fn fake() -> SocketAddr {
    static ADDR: OnceLock<SocketAddr> = OnceLock::new();
    *ADDR.get_or_init(|| {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind fake AI provider");
        let addr = listener.local_addr().expect("fake address");
        listener.set_nonblocking(true).expect("nonblocking listener");
        std::thread::spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("fake runtime");
            rt.block_on(async move {
                let listener = tokio::net::TcpListener::from_std(listener).expect("tokio listener");
                let app = Router::new().route("/{scenario}/v1/chat/completions", post(chat_completions));
                axum::serve(listener, app).await.expect("fake server");
            });
        });
        addr
    })
}

/// A unique scenario path for one test.
fn scenario(kind: &str) -> String {
    format!("{kind}-{}", Uuid::now_v7())
}

struct Provider<'a> {
    scenario: &'a str,
    key: Option<&'a str>,
    priced: bool,
}

async fn app_with(p: Provider<'_>) -> TestApp {
    let url = format!("http://{}/{}/v1/", fake(), p.scenario);
    let key = p.key.map(str::to_owned);
    let priced = p.priced;
    TestApp::with_config(move |c| {
        c.ai_provider = "openai".into();
        c.ai_api_url = Some(url);
        c.ai_api_key = key;
        c.ai_model = Some(MODEL.into());
        if priced {
            c.ai_price_input_per_mtok = PRICE_INPUT;
            c.ai_price_output_per_mtok = PRICE_OUTPUT;
        }
    })
    .await
}

/// A priced provider with a key: the usual setup.
async fn app_for(scenario: &str) -> TestApp {
    app_with(Provider { scenario, key: Some("sk-test"), priced: true }).await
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

/// `n` appears in `text` as a number of its own (not inside a longer number, an id or a fraction), so random
/// hex in the payload can never match by chance.
fn has_number(text: &str, n: &str) -> bool {
    text.match_indices(n).any(|(i, _)| {
        let before = text[..i].chars().next_back();
        let after = text[i + n.len()..].chars().next();
        !before.is_some_and(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
            && !after.is_some_and(|c| c.is_ascii_alphanumeric())
    })
}

#[tokio::test]
async fn anonymized_chat_round_trip_records_the_cost() {
    let s = scenario("ok");
    let app = app_for(&s).await;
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

    // The request: bearer key, the rules first, the answer forced through the `answer` function.
    let sent = recorded(&s);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].auth.as_deref(), Some("Bearer sk-test"));
    let body = &sent[0].body;
    assert_eq!(body["model"], MODEL);
    assert_eq!(body["messages"][0]["role"], "system");
    assert_eq!(body["tools"][0]["function"]["name"], "answer");
    assert_eq!(body["tool_choice"]["function"]["name"], "answer");

    // What left the server: roles instead of names, percentages instead of euro, no ids, no emails.
    let text = body.to_string();
    for secret in [
        "Mario".to_owned(),
        "Personale".to_owned(),
        mario.email.clone(),
        mario.account_id.to_string(),
        mario.household_id.to_string(),
        btc.to_string(),
        "1.000 €".to_owned(),
    ] {
        assert!(!text.contains(&secret), "`{secret}` was sent to the model: {text}");
    }
    for amount in ["4000", "3000", "1000"] {
        assert!(!has_number(&text, amount), "the amount {amount} was sent to the model: {text}");
    }
    assert!(text.contains("titolare"), "{text}");
    assert!(text.contains("25% del patrimonio"), "{text}");

    // The hub names the engine and the privacy mode in use.
    let (_, hub) = mario.get("/agent/hub").await;
    assert_eq!(hub["model"], format!("{MODEL} · cloud anonimizzato"), "{hub}");
}

#[tokio::test]
async fn full_mode_sends_the_data_as_is() {
    let s = scenario("ok");
    let app = app_for(&s).await;
    let luigi = app.register("Luigi").await;
    seed_portfolio(&app, &luigi).await;
    set_mode(&app, &luigi, "cloud_full").await;

    let (status, ex) = ask(&luigi, "Ho 1.000 € sul conto: dove li metto?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    let text = recorded(&s)[0].body.to_string();
    assert!(text.contains("Luigi"), "{text}");
    assert!(text.contains("Personale"), "{text}");
    assert!(text.contains("1.000 €"), "{text}");
}

#[tokio::test]
async fn on_device_mode_never_calls_the_model() {
    let s = scenario("ok");
    let app = app_for(&s).await;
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
    assert!(recorded(&s).is_empty());
}

#[tokio::test]
async fn without_a_key_no_authorization_header_is_sent_and_unpriced_calls_are_free() {
    let s = scenario("ok");
    let app = app_with(Provider { scenario: &s, key: None, priced: false }).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["reply"]["content"], CHAT_REPLY);
    let sent = recorded(&s);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].auth, None, "a local server gets no Authorization header");
    // The call counts, but with no prices it costs nothing.
    let usage = month_usage(&mario).await;
    assert_eq!(usage["calls"], 1);
    assert_eq!(usage["costEur"], json!(0.0));
}

#[tokio::test]
async fn upstream_errors_become_a_friendly_reply_and_a_failed_run() {
    let s = scenario("fail-500");
    let app = app_for(&s).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va il portafoglio?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    let content = ex["reply"]["content"].as_str().unwrap();
    assert!(content.contains("non riesco"), "{content}");
    // One retry, then give up; nothing is billed.
    assert_eq!(recorded(&s).len(), 2);
    let usage = month_usage(&mario).await;
    assert_eq!(usage["calls"], 0);
    assert_eq!(usage["costEur"], json!(0.0));

    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["status"], "failed");
    assert_eq!(run["accountId"], mario.account_id.to_string());
    assert_eq!(recorded(&s).len(), 4);
}

#[tokio::test]
async fn a_rate_limited_call_is_retried_once() {
    let s = scenario("flaky-429");
    let app = app_for(&s).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["reply"]["content"], CHAT_REPLY);
    assert_eq!(recorded(&s).len(), 2);
    assert_eq!(month_usage(&mario).await["costEur"], json!(COST));
}

#[tokio::test]
async fn an_answer_that_is_not_json_is_kept_as_text() {
    let s = scenario("garbage");
    let app = app_for(&s).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["reply"]["content"], GARBAGE);
    assert!(ex["reply"]["rich"].is_null());
}

#[tokio::test]
async fn a_server_without_tools_is_asked_again_with_the_schema_in_the_prompt() {
    let s = scenario("notools");
    let app = app_for(&s).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, ex) = ask(&mario, "Come va?").await;
    assert_eq!(status, StatusCode::CREATED, "{ex}");
    assert_eq!(ex["reply"]["content"], CHAT_REPLY);
    let sent = recorded(&s);
    assert_eq!(sent.len(), 2, "the 400 is not retried as is");
    assert!(sent[0].body.get("tools").is_some());
    assert!(sent[1].body.get("tools").is_none() && sent[1].body.get("tool_choice").is_none());
    let system = sent[1].body["messages"][0]["content"].as_str().unwrap();
    assert!(system.contains("\"suggestion\""), "the schema moves into the prompt: {system}");
    assert_eq!(month_usage(&mario).await["costEur"], json!(COST), "only the answered call is billed");

    // Runs work the same way.
    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["status"], "succeeded", "{run}");
    assert_eq!(run["conclusion"], "Conclusione scritta dal modello.");
}

#[tokio::test]
async fn a_server_that_ignores_tools_can_answer_in_the_content() {
    let s = scenario("ignore");
    let app = app_for(&s).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, d) =
        mario.post("/agent/automations/parse", json!({ "text": "Il lunedì alle otto voglio il report" })).await;
    assert_eq!(status, StatusCode::OK, "{d}");
    assert_eq!(d["trigger"], json!({ "type": "schedule", "time": "08:00", "days": ["mon"] }));
    assert_eq!(recorded(&s).len(), 1);
}

#[tokio::test]
async fn runs_and_rule_parsing_go_through_the_model() {
    let s = scenario("ok");
    let app = app_for(&s).await;
    let mario = app.register("Mario").await;
    seed_portfolio(&app, &mario).await;

    let (status, run) = mario.post("/agent/runs", json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{run}");
    assert_eq!(run["status"], "succeeded");
    assert_eq!(run["conclusion"], "Conclusione scritta dal modello.");
    assert_eq!(run["costEur"], json!(COST));
    assert_eq!(run["steps"][0]["title"], "Ho letto il portafoglio");
    assert_eq!(run["model"], MODEL, "the run stores the provider's model id");
    // The deterministic numbers stay: the rebalance proposal is still computed on the server.
    assert_eq!(run["suggestionIds"].as_array().unwrap().len(), 1, "{run}");
    let sent = recorded(&s);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].body["max_tokens"], 8_192);

    let (status, d) =
        mario.post("/agent/automations/parse", json!({ "text": "Il lunedì alle otto voglio il report" })).await;
    assert_eq!(status, StatusCode::OK, "{d}");
    assert_eq!(d["trigger"], json!({ "type": "schedule", "time": "08:00", "days": ["mon"] }));
    assert_eq!(d["action"], json!({ "type": "report", "kind": "weekly" }));
    assert_eq!(d["costEur"], json!(COST));
    assert_eq!(recorded(&s).len(), 2);

    let usage = month_usage(&mario).await;
    assert_eq!(usage["calls"], 2);
    assert_eq!(usage["costEur"], json!(0.0688));
}
