mod common;

use axum::http::{Method, StatusCode};
use serde_json::json;

#[tokio::test]
async fn health() {
    let app = common::TestApp::new().await;
    let (status, body) = app.send(Method::GET, "/health", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "ok");
}

#[tokio::test]
async fn register_creates_household_and_personal_account() {
    let app = common::TestApp::new().await;
    let me = app.register("Mario Rossi").await.me;
    assert_eq!(me["person"]["initials"], "MR");
    assert_eq!(me["person"]["householdRole"], "admin");
    let accounts = me["accounts"].as_array().unwrap();
    assert_eq!(accounts.len(), 1);
    assert_eq!(accounts[0]["kind"], "personal");
    assert_eq!(accounts[0]["role"], "owner");
    assert!(accounts[0]["permissions"].as_array().unwrap().contains(&json!("plan.approve")));
    assert_eq!(me["strongAuthValid"], true);
}

#[tokio::test]
async fn duplicate_email_is_rejected_case_insensitively() {
    let app = common::TestApp::new().await;
    let user = app.register("Anna").await;
    let (status, body) = app
        .send(
            Method::POST,
            "/auth/register",
            None,
            Some(
                json!({ "email": user.email.to_uppercase(), "password": "another long password", "displayName": "X" }),
            ),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["message"], "Questa email è già registrata");
}

#[tokio::test]
async fn login_refresh_logout() {
    let app = common::TestApp::new().await;
    let user = app.register("Luca").await;

    let (status, _) = app
        .send(Method::POST, "/auth/login", None, Some(json!({ "email": user.email, "password": "wrong password" })))
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, tokens) = app
        .send(
            Method::POST,
            "/auth/login",
            None,
            Some(json!({ "email": user.email, "password": "correct horse battery", "deviceName": "Pixel 9" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let refresh = tokens["refreshToken"].as_str().unwrap();

    // Refresh rotates: the old refresh token stops working.
    let (status, rotated) =
        app.send(Method::POST, "/auth/refresh", None, Some(json!({ "refreshToken": refresh }))).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = app.send(Method::POST, "/auth/refresh", None, Some(json!({ "refreshToken": refresh }))).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Two devices are listed; logging out one revokes its access token immediately.
    let access = rotated["accessToken"].as_str().unwrap();
    let (_, sessions) = app.send(Method::GET, "/auth/sessions", Some(access), None).await;
    assert_eq!(sessions.as_array().unwrap().len(), 2);
    let (status, _) = app.send(Method::POST, "/auth/logout", Some(access), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = app.send(Method::GET, "/auth/me", Some(access), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // The first device still works.
    let (status, _) = user.get("/auth/me").await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn strong_auth_needs_the_password() {
    let app = common::TestApp::new().await;
    let user = app.register("Sara").await;
    let (status, _) = user.post("/auth/strong-auth", json!({ "password": "nope" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = user.post("/auth/strong-auth", json!({ "password": "correct horse battery" })).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn requests_without_a_token_are_rejected() {
    let app = common::TestApp::new().await;
    let (status, body) = app.send(Method::GET, "/auth/me", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");
}
