//! The demo seed's agent data, on a scratch database (the shared test database keeps whatever demo it was seeded
//! with first, so a seed change is only visible on a fresh one): automations are canonical rules with a summary
//! that can be edited, run steps are numbered from 1, and the December briefing's crypto card is actionable.

use api::{
    config::Config,
    seed::{self, DEMO_PASSWORD, OWNER_EMAIL},
    state::AppState,
};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
};
use entity::{agent_run_steps, reports, suggestions};
use migration::{Migrator, MigratorTrait};
use sea_orm::{ColumnTrait, ConnectionTrait, Database, DatabaseConnection, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

fn server_url() -> String {
    let url =
        std::env::var("TEST_DATABASE_URL").unwrap_or_else(|_| "postgres://postgres@127.0.0.1:54329/money_you".into());
    url.rsplit_once('/').map(|(base, _)| base.to_owned()).unwrap_or(url)
}

async fn send(
    router: &Router,
    method: Method,
    path: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut req = Request::builder().method(method).uri(format!("/api/v1{path}"));
    if let Some(token) = token {
        req = req.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let req = match body {
        Some(b) => req.header(header::CONTENT_TYPE, "application/json").body(Body::from(b.to_string())),
        None => req.body(Body::empty()),
    }
    .unwrap();
    let res = router.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = to_bytes(res.into_body(), 10 * 1024 * 1024).await.unwrap();
    (status, if bytes.is_empty() { Value::Null } else { serde_json::from_slice(&bytes).unwrap_or(Value::Null) })
}

async fn checks(db: DatabaseConnection, url: String) {
    Migrator::up(&db, None).await.expect("migrate scratch database");
    seed::seed_demo_if_empty_with(&db, true).await.expect("demo seed");
    let router = api::app::router(AppState::new(db.clone(), Config::for_tests(url)));

    let (status, tokens) = send(
        &router,
        Method::POST,
        "/auth/login",
        None,
        Some(json!({"email": OWNER_EMAIL, "password": DEMO_PASSWORD, "deviceName": "seed test"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{tokens}");
    let token = tokens["accessToken"].as_str().unwrap();

    // Every automation validates: it has a summary and can be patched.
    let (status, list) = send(&router, Method::GET, "/agent/automations", Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 7);
    for a in list {
        assert!(a["summary"]["when"].is_string(), "no summary: {a}");
        let (status, body) = send(
            &router,
            Method::PATCH,
            &format!("/agent/automations/{}", a["id"].as_str().unwrap()),
            Some(token),
            Some(json!({"name": a["name"], "trigger": a["trigger"]})),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "patch {}: {body}", a["name"]);
    }
    let names: Vec<&str> = list.iter().map(|a| a["name"].as_str().unwrap()).collect();
    assert!(names.contains(&"Report del mattino") && names.contains(&"Allarme volatilità"), "{names:?}");

    // Run steps start at 1.
    let first = agent_run_steps::Entity::find()
        .order_by_asc(agent_run_steps::Column::Position)
        .one(&db)
        .await
        .unwrap()
        .expect("seeded steps");
    assert_eq!(first.position, 1);

    // The briefing's crypto card points at an open pause suggestion.
    let briefing = reports::Entity::find()
        .filter(reports::Column::Kind.eq("briefing"))
        .one(&db)
        .await
        .unwrap()
        .expect("seeded briefing");
    let card = briefing.body["actions"].as_array().unwrap().iter().find(|a| a["id"] == "crypto").unwrap().clone();
    let id: Uuid = card["suggestionId"].as_str().expect("crypto card suggestionId").parse().unwrap();
    let suggestion = suggestions::Entity::find_by_id(id).one(&db).await.unwrap().expect("linked suggestion");
    assert_eq!(suggestion.kind, card["suggestionKind"].as_str().unwrap());
    assert_eq!(suggestion.status, "open");
    assert_eq!(suggestion.run_id, briefing.run_id, "same run as the briefing, so the card picks it");
}

#[tokio::test]
async fn demo_agent_data_is_canonical_and_actionable() {
    let server = server_url();
    let admin = Database::connect(format!("{server}/postgres")).await.expect("connect to the server");
    let name = format!("money_you_seed_{}", Uuid::now_v7().simple());
    admin.execute_unprepared(&format!("CREATE DATABASE {name}")).await.unwrap();
    let url = format!("{server}/{name}");
    let db = Database::connect(&url).await.unwrap();

    // Run the checks in a task so the scratch database is dropped even when one fails.
    let outcome = tokio::spawn(checks(db.clone(), url)).await;
    db.close().await.ok();
    admin.execute_unprepared(&format!("DROP DATABASE IF EXISTS {name} WITH (FORCE)")).await.unwrap();
    if let Err(e) = outcome {
        std::panic::resume_unwind(e.into_panic());
    }
}
