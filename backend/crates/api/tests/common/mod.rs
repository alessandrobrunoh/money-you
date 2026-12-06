//! Integration-test harness: the real router against a real PostgreSQL (`TEST_DATABASE_URL`, default the local
//! dev database). Tests isolate themselves by registering fresh users, which get their own household (tenant).

#![allow(dead_code)]

use std::time::Duration;

use api::{config::Config, state::AppState};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
};
use migration::{Migrator, MigratorTrait};
use sea_orm::{Database, DatabaseConnection};
use serde_json::{Value, json};
use tokio::sync::OnceCell;
use tower::ServiceExt;
use uuid::Uuid;

static MIGRATED: OnceCell<()> = OnceCell::const_new();

pub fn database_url() -> String {
    std::env::var("TEST_DATABASE_URL").unwrap_or_else(|_| "postgres://postgres@127.0.0.1:54329/money_you".into())
}

pub struct TestApp {
    pub router: Router,
    pub db: DatabaseConnection,
}

impl TestApp {
    pub async fn new() -> Self {
        let db = Database::connect(database_url()).await.expect("connect to test database");
        MIGRATED.get_or_init(|| async { Migrator::up(&db, None).await.expect("migrate test database") }).await;
        let config = Config {
            addr: "127.0.0.1:0".parse().unwrap(),
            database_url: database_url(),
            jwt_secret: "test-secret-test-secret-test-secret!".into(),
            access_token_ttl: Duration::from_secs(900),
            refresh_token_ttl: Duration::from_secs(86_400),
            cors_origins: vec!["http://localhost:4200".into()],
            run_migrations: false,
            seed_demo: false,
        };
        let router = api::app::router(AppState::new(db.clone(), config));
        Self { router, db }
    }

    /// Send a request; returns the status and the JSON body (`Null` when empty).
    pub async fn send(
        &self,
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
        let res = self.router.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = to_bytes(res.into_body(), 10 * 1024 * 1024).await.unwrap();
        let json = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into()))
        };
        (status, json)
    }

    /// Register a brand-new user (and household) and return a signed-in client.
    pub async fn register(&self, display_name: &str) -> Client<'_> {
        // Display names may be non-ASCII ("Papà"); the email's local part must not be.
        let local: String =
            display_name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '.' }).collect();
        let email = format!("{local}-{}@test.local", Uuid::now_v7());
        let (status, tokens) = self
            .send(
                Method::POST,
                "/auth/register",
                None,
                Some(json!({
                    "email": email,
                    "password": "correct horse battery",
                    "displayName": display_name,
                    "deviceName": "test"
                })),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "register failed: {tokens}");
        let token = tokens["accessToken"].as_str().unwrap().to_owned();
        let (_, me) = self.send(Method::GET, "/auth/me", Some(&token), None).await;
        Client {
            app: self,
            email,
            token,
            refresh_token: tokens["refreshToken"].as_str().unwrap().to_owned(),
            account_id: me["activeAccountId"].as_str().unwrap().parse().unwrap(),
            person_id: me["person"]["id"].as_str().unwrap().parse().unwrap(),
            household_id: me["household"]["id"].as_str().unwrap().parse().unwrap(),
            me,
        }
    }
}

/// A signed-in user. `account_id` is their personal account.
pub struct Client<'a> {
    pub app: &'a TestApp,
    pub email: String,
    pub token: String,
    pub refresh_token: String,
    pub account_id: Uuid,
    pub person_id: Uuid,
    pub household_id: Uuid,
    pub me: Value,
}

impl Client<'_> {
    pub async fn get(&self, path: &str) -> (StatusCode, Value) {
        self.app.send(Method::GET, path, Some(&self.token), None).await
    }
    pub async fn post(&self, path: &str, body: Value) -> (StatusCode, Value) {
        self.app.send(Method::POST, path, Some(&self.token), Some(body)).await
    }
    pub async fn put(&self, path: &str, body: Value) -> (StatusCode, Value) {
        self.app.send(Method::PUT, path, Some(&self.token), Some(body)).await
    }
    pub async fn patch(&self, path: &str, body: Value) -> (StatusCode, Value) {
        self.app.send(Method::PATCH, path, Some(&self.token), Some(body)).await
    }
    pub async fn delete(&self, path: &str) -> (StatusCode, Value) {
        self.app.send(Method::DELETE, path, Some(&self.token), None).await
    }
    /// `/accounts/{account_id}{rest}` on the personal account.
    pub fn acct(&self, rest: &str) -> String {
        format!("/accounts/{}{rest}", self.account_id)
    }
}
