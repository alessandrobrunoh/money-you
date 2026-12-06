//! Auth hardening: two-step verification, recovery codes, password reset, email verification, refresh-token reuse
//! detection, account lockout, per-IP limits and the security log.

mod common;

use api::auth::totp;
use axum::{
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header},
};
use chrono::{DateTime, Duration, FixedOffset, Utc};
use common::TestApp;
use entity::{auth_tokens, outbox_emails, security_events, sessions, users};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, sea_query::Expr};
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const PASSWORD: &str = "correct horse battery";

/// The TOTP code `offset` steps away from now. Waits out the last second of a period so the server checks the
/// code in the same step it was computed for.
async fn totp_code(secret: &str, offset: i64) -> String {
    if Utc::now().timestamp().rem_euclid(totp::PERIOD) >= totp::PERIOD - 1 {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    }
    let key = totp::decode_secret(secret).expect("base32 secret");
    totp::code_at(&key, Utc::now().timestamp() + offset * totp::PERIOD)
}

/// A 6-digit code guaranteed to differ from `code`.
fn wrong(code: &str) -> String {
    let n: u32 = code.parse().unwrap();
    format!("{:06}", (n + 1) % 1_000_000)
}

/// The newest email of `kind` sent to `to`.
async fn latest_email(app: &TestApp, to: &str, kind: &str) -> outbox_emails::Model {
    outbox_emails::Entity::find()
        .filter(outbox_emails::Column::ToAddress.eq(to))
        .filter(outbox_emails::Column::Kind.eq(kind))
        .order_by_desc(outbox_emails::Column::CreatedAt)
        .one(&app.db)
        .await
        .unwrap()
        .unwrap_or_else(|| panic!("no {kind} email to {to}"))
}

/// The `token=` value of a link in an email body.
fn token_in(body: &str) -> String {
    let start = body.find("token=").expect("link with a token") + "token=".len();
    body[start..].chars().take_while(|c| !c.is_whitespace()).collect()
}

fn ago(duration: Duration) -> DateTime<FixedOffset> {
    (Utc::now() - duration).into()
}

async fn login(app: &TestApp, email: &str, password: &str) -> (StatusCode, Value) {
    app.send(
        Method::POST,
        "/auth/login",
        None,
        Some(json!({ "email": email, "password": password, "deviceName": "Pixel 9" })),
    )
    .await
}

async fn kinds_of_events(app: &TestApp, token: &str) -> Vec<String> {
    let (status, events) = app.send(Method::GET, "/auth/security-events", Some(token), None).await;
    assert_eq!(status, StatusCode::OK);
    events.as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap().to_owned()).collect()
}

#[tokio::test]
async fn two_factor_enrolment_login_with_code_and_recovery_codes() {
    let app = TestApp::new().await;
    let user = app.register("Mario").await;
    assert_eq!(user.me["user"]["totpEnabled"], false);
    assert_eq!(user.me["user"]["recoveryCodesRemaining"], 0);

    let (status, _) = user.post("/auth/totp/confirm", json!({ "code": "123456" })).await;
    assert_eq!(status, StatusCode::CONFLICT, "confirm before setup");

    let (status, setup) = user.post("/auth/totp/setup", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{setup}");
    let secret = setup["secret"].as_str().unwrap().to_owned();
    let uri = setup["otpauthUri"].as_str().unwrap();
    assert!(uri.starts_with("otpauth://totp/Money%20You:"), "{uri}");
    assert!(uri.contains(&format!("secret={secret}")) && uri.contains("issuer=Money%20You"), "{uri}");

    let code = totp_code(&secret, -1).await;
    let (status, _) = user.post("/auth/totp/confirm", json!({ "code": wrong(&code) })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, confirmed) = user.post("/auth/totp/confirm", json!({ "code": code })).await;
    assert_eq!(status, StatusCode::OK, "{confirmed}");
    let codes: Vec<String> =
        confirmed["recoveryCodes"].as_array().unwrap().iter().map(|c| c.as_str().unwrap().to_owned()).collect();
    assert_eq!(codes.len(), 10);
    let (_, me) = user.get("/auth/me").await;
    assert_eq!(me["user"]["totpEnabled"], true);
    assert_eq!(me["user"]["recoveryCodesRemaining"], 10);

    // The password alone now only earns an MFA token, which does not authenticate requests.
    let (status, challenge) = login(&app, &user.email, PASSWORD).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(challenge["mfaRequired"], true);
    assert_eq!(challenge["expiresIn"], 300);
    assert!(challenge.get("accessToken").is_none());
    let mfa_token = challenge["mfaToken"].as_str().unwrap();
    let (status, _) = app.send(Method::GET, "/auth/me", Some(mfa_token), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let code = totp_code(&secret, 0).await;
    let (status, _) = app
        .send(Method::POST, "/auth/login/mfa", None, Some(json!({ "mfaToken": mfa_token, "code": wrong(&code) })))
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, tokens) =
        app.send(Method::POST, "/auth/login/mfa", None, Some(json!({ "mfaToken": mfa_token, "code": code }))).await;
    assert_eq!(status, StatusCode::OK, "{tokens}");
    let access = tokens["accessToken"].as_str().unwrap().to_owned();
    let session_id: Uuid = tokens["sessionId"].as_str().unwrap().parse().unwrap();
    let session = sessions::Entity::find_by_id(session_id).one(&app.db).await.unwrap().unwrap();
    assert!(session.mfa_verified);
    assert_eq!(session.device_name, "Pixel 9", "device details travel in the MFA token");

    // Strong auth with a TOTP code; the same code cannot be replayed.
    let code = totp_code(&secret, 1).await;
    let (status, _) = app.send(Method::POST, "/auth/strong-auth", Some(&access), Some(json!({ "code": code }))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = app.send(Method::POST, "/auth/strong-auth", Some(&access), Some(json!({ "code": code }))).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "a TOTP code is single-use");

    // A recovery code works once (case and dashes do not matter).
    let mfa = |challenge: &Value| challenge["mfaToken"].as_str().unwrap().to_owned();
    let (_, challenge) = login(&app, &user.email, PASSWORD).await;
    let (status, tokens) = app
        .send(
            Method::POST,
            "/auth/login/mfa",
            None,
            Some(json!({ "mfaToken": mfa(&challenge), "recoveryCode": codes[0].to_uppercase() })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{tokens}");
    let access = tokens["accessToken"].as_str().unwrap().to_owned();
    let (_, me) = app.send(Method::GET, "/auth/me", Some(&access), None).await;
    assert_eq!(me["user"]["recoveryCodesRemaining"], 9);
    assert!(latest_email(&app, &user.email, "recovery_code_used").await.body_text.contains("Ti restano 9 codici"));

    let (_, challenge) = login(&app, &user.email, PASSWORD).await;
    let (status, _) = app
        .send(
            Method::POST,
            "/auth/login/mfa",
            None,
            Some(json!({ "mfaToken": mfa(&challenge), "recoveryCode": codes[0] })),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "recovery codes are single-use");

    // Regenerating replaces every code.
    let (status, regenerated) =
        app.send(Method::POST, "/auth/recovery-codes/regenerate", Some(&access), Some(json!({}))).await;
    assert_eq!(status, StatusCode::OK);
    let fresh = regenerated["recoveryCodes"][0].as_str().unwrap().to_owned();
    let (_, challenge) = login(&app, &user.email, PASSWORD).await;
    let (status, _) = app
        .send(
            Method::POST,
            "/auth/login/mfa",
            None,
            Some(json!({ "mfaToken": mfa(&challenge), "recoveryCode": codes[1] })),
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "old codes stop working");
    let (status, _) = app
        .send(
            Method::POST,
            "/auth/login/mfa",
            None,
            Some(json!({ "mfaToken": mfa(&challenge), "recoveryCode": fresh })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let kinds = kinds_of_events(&app, &access).await;
    for kind in ["totp_enabled", "mfa_challenge", "mfa_failed", "recovery_code_used", "recovery_codes_regenerated"] {
        assert!(kinds.iter().any(|k| k == kind), "missing {kind} in {kinds:?}");
    }

    // Disabling needs the password (or a code); afterwards the password is enough again.
    let (status, _) = app
        .send(Method::POST, "/auth/totp/disable", Some(&access), Some(json!({ "password": "wrong password" })))
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) =
        app.send(Method::POST, "/auth/totp/disable", Some(&access), Some(json!({ "password": PASSWORD }))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, me) = app.send(Method::GET, "/auth/me", Some(&access), None).await;
    assert_eq!(me["user"]["totpEnabled"], false);
    assert_eq!(me["user"]["recoveryCodesRemaining"], 0);
    latest_email(&app, &user.email, "totp_disabled").await;
    let (status, tokens) = login(&app, &user.email, PASSWORD).await;
    assert_eq!(status, StatusCode::OK);
    assert!(tokens["accessToken"].is_string() && tokens.get("mfaRequired").is_none());
}

#[tokio::test]
async fn totp_setup_needs_strong_auth() {
    let app = TestApp::new().await;
    let user = app.register("Giulia").await;
    // Age the sign-in strong auth beyond its 5-minute window.
    let user_id: Uuid = user.me["user"]["id"].as_str().unwrap().parse().unwrap();
    sessions::Entity::update_many()
        .col_expr(sessions::Column::StrongAuthAt, Expr::value(ago(Duration::minutes(10))))
        .filter(sessions::Column::UserId.eq(user_id))
        .exec(&app.db)
        .await
        .unwrap();
    let (status, body) = user.post("/auth/totp/setup", json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["message"], "strong_auth_required");
    let (status, _) = user.post("/auth/strong-auth", json!({ "password": PASSWORD })).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = user.post("/auth/totp/setup", json!({})).await;
    assert_eq!(status, StatusCode::OK);
    // Without two-step verification a code cannot replace the password.
    let (status, _) = user.post("/auth/strong-auth", json!({ "code": "123456" })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn lockout_after_five_failures_and_password_reset() {
    let app = TestApp::new().await;
    let user = app.register("Luca").await;

    for attempt in 1..=4 {
        let (status, _) = login(&app, &user.email, "wrong password").await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "attempt {attempt}");
    }
    let (status, body) = login(&app, &user.email, "wrong password").await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "{body}");
    assert_eq!(body["error"]["code"], "too_many_requests");
    let retry = body["error"]["details"]["retryAfter"].as_u64().unwrap();
    assert!((14 * 60..=15 * 60).contains(&retry), "{retry}");
    let (status, _) = login(&app, &user.email, PASSWORD).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "even the right password waits");
    let row =
        users::Entity::find().filter(users::Column::Email.eq(user.email.as_str())).one(&app.db).await.unwrap().unwrap();
    assert_eq!(row.failed_login_count, 5);
    assert!(row.locked_until.is_some());

    // Forgot password: always 202, even for unknown addresses.
    let (status, _) =
        app.send(Method::POST, "/auth/password/forgot", None, Some(json!({ "email": "nobody-here@test.local" }))).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let (status, _) = app
        .send(Method::POST, "/auth/password/forgot", None, Some(json!({ "email": user.email.to_uppercase() })))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let email = latest_email(&app, &user.email, "reset_password").await;
    assert!(email.body_text.contains("http://localhost:4200/reset-password?token="), "{}", email.body_text);
    let token = token_in(&email.body_text);
    let stored = auth_tokens::Entity::find()
        .filter(auth_tokens::Column::TokenHash.eq(api::auth::tokens::hash_token(&token)))
        .one(&app.db)
        .await
        .unwrap()
        .expect("only the hash is stored");
    assert_eq!(stored.purpose, "reset_password");
    assert!(stored.expires_at <= Utc::now() + Duration::hours(1));

    let reset = |token: String, password: &str| {
        let body = json!({ "token": token, "newPassword": password });
        app.send(Method::POST, "/auth/password/reset", None, Some(body))
    };
    assert_eq!(reset("not-a-token".into(), "a brand new password").await.0, StatusCode::BAD_REQUEST);
    assert_eq!(reset(token.clone(), "short").await.0, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(reset(token.clone(), "a brand new password").await.0, StatusCode::NO_CONTENT);
    assert_eq!(reset(token, "another new password").await.0, StatusCode::BAD_REQUEST, "tokens are single-use");

    // Every session is gone, the lock is cleared and only the new password works.
    let (status, _) = user.get("/auth/me").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = login(&app, &user.email, PASSWORD).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, tokens) = login(&app, &user.email, "a brand new password").await;
    assert_eq!(status, StatusCode::OK);
    let row =
        users::Entity::find().filter(users::Column::Email.eq(user.email.as_str())).one(&app.db).await.unwrap().unwrap();
    assert_eq!(row.failed_login_count, 0);
    assert!(row.email_verified_at.is_some(), "the reset link proves the address");

    let kinds = kinds_of_events(&app, tokens["accessToken"].as_str().unwrap()).await;
    for kind in ["login_failed", "account_locked", "password_reset_requested", "password_reset"] {
        assert!(kinds.iter().any(|k| k == kind), "missing {kind} in {kinds:?}");
    }
    latest_email(&app, &user.email, "password_reset_done").await;
}

#[tokio::test]
async fn refresh_token_reuse_revokes_the_session() {
    let app = TestApp::new().await;
    let user = app.register("Sara").await;
    let (_, tokens) = login(&app, &user.email, PASSWORD).await;
    let session_id: Uuid = tokens["sessionId"].as_str().unwrap().parse().unwrap();
    let refresh = |token: &str| app.send(Method::POST, "/auth/refresh", None, Some(json!({ "refreshToken": token })));

    let first = tokens["refreshToken"].as_str().unwrap().to_owned();
    let (status, rotated) = refresh(&first).await;
    assert_eq!(status, StatusCode::OK);
    let second = rotated["refreshToken"].as_str().unwrap().to_owned();

    // Right after a rotation an old token is only refused (two tabs racing), the session survives.
    assert_eq!(refresh(&first).await.0, StatusCode::UNAUTHORIZED);
    let (status, rotated) = refresh(&second).await;
    assert_eq!(status, StatusCode::OK);
    let third = rotated["refreshToken"].as_str().unwrap().to_owned();
    let access = rotated["accessToken"].as_str().unwrap().to_owned();

    // Later, replaying the previous token means it was copied: the whole session is revoked.
    sessions::Entity::update_many()
        .col_expr(sessions::Column::LastSeenAt, Expr::value(ago(Duration::minutes(1))))
        .filter(sessions::Column::Id.eq(session_id))
        .exec(&app.db)
        .await
        .unwrap();
    assert_eq!(refresh(&second).await.0, StatusCode::UNAUTHORIZED);
    let session = sessions::Entity::find_by_id(session_id).one(&app.db).await.unwrap().unwrap();
    assert!(session.revoked_at.is_some());
    assert_eq!(refresh(&third).await.0, StatusCode::UNAUTHORIZED, "the thief's token dies too");
    let (status, _) = app.send(Method::GET, "/auth/me", Some(&access), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let reuse = security_events::Entity::find()
        .filter(security_events::Column::Kind.eq("refresh_reuse"))
        .filter(security_events::Column::UserId.eq(session.user_id))
        .one(&app.db)
        .await
        .unwrap()
        .expect("refresh_reuse event");
    assert_eq!(reuse.detail["sessionId"], session_id.to_string());
    // The other device is untouched.
    assert_eq!(user.get("/auth/me").await.0, StatusCode::OK);
}

#[tokio::test]
async fn email_verification_flow() {
    let app = TestApp::new().await;
    let user = app.register("Anna").await;
    assert_eq!(user.me["user"]["emailVerified"], false);

    let email = latest_email(&app, &user.email, "verify_email").await;
    assert_eq!(email.subject, "Conferma il tuo indirizzo email");
    assert!(email.body_text.contains("http://localhost:4200/verify-email?token="), "{}", email.body_text);
    let token = token_in(&email.body_text);

    let (status, body) = user.post("/auth/verify-email/resend", json!({})).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS, "one email per minute: {body}");

    let verify = |token: String| app.send(Method::POST, "/auth/verify-email", None, Some(json!({ "token": token })));
    assert_eq!(verify("bogus".into()).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(verify(token.clone()).await.0, StatusCode::NO_CONTENT);
    assert_eq!(verify(token).await.0, StatusCode::BAD_REQUEST, "single use");
    let (_, me) = user.get("/auth/me").await;
    assert_eq!(me["user"]["emailVerified"], true);
    let (status, _) = user.post("/auth/verify-email/resend", json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT, "already verified");

    // A resend after a minute replaces the earlier link.
    let other = app.register("Bruno").await;
    let old = token_in(&latest_email(&app, &other.email, "verify_email").await.body_text);
    let user_id: Uuid = other.me["user"]["id"].as_str().unwrap().parse().unwrap();
    auth_tokens::Entity::update_many()
        .col_expr(auth_tokens::Column::CreatedAt, Expr::value(ago(Duration::minutes(2))))
        .filter(auth_tokens::Column::UserId.eq(user_id))
        .exec(&app.db)
        .await
        .unwrap();
    let (status, _) = other.post("/auth/verify-email/resend", json!({})).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let new = token_in(&latest_email(&app, &other.email, "verify_email").await.body_text);
    assert_ne!(old, new);
    assert_eq!(verify(old).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(verify(new).await.0, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn forgot_password_is_limited_per_ip() {
    let app = TestApp::new().await;
    // A unique key per run: the limiter lives in this process, shared by every test in the binary.
    let ip = format!("203.0.113.7-{}", Uuid::now_v7());
    let forgot = |forwarded: String| {
        let req = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/auth/password/forgot")
            .header(header::CONTENT_TYPE, "application/json")
            // The proxy appends the real peer last; earlier entries are client-controlled.
            .header("x-forwarded-for", forwarded)
            .body(Body::from(json!({ "email": "nobody-here@test.local" }).to_string()))
            .unwrap();
        let router = app.router.clone();
        async move {
            let res = router.oneshot(req).await.unwrap();
            let status = res.status();
            let retry = res.headers().get(header::RETRY_AFTER).cloned();
            let body = to_bytes(res.into_body(), 1 << 20).await.unwrap();
            (status, retry, body)
        }
    };
    for i in 0..20 {
        let (status, _, _) = forgot(format!("10.0.0.{i}, {ip}")).await;
        assert_eq!(status, StatusCode::ACCEPTED, "request {i}");
    }
    let (status, retry, body) = forgot(format!("1.2.3.4, {ip}")).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert!(retry.is_some());
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(body["error"]["code"], "too_many_requests");
    // Another client is not affected.
    let (status, _, _) = forgot(format!("{ip}-other")).await;
    assert_eq!(status, StatusCode::ACCEPTED);
}

#[tokio::test]
async fn security_events_are_private_and_newest_first() {
    let app = TestApp::new().await;
    let user = app.register("Paola").await;
    let other = app.register("Marco").await;
    let (status, _) = login(&app, &user.email, "wrong password").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, events) = user.get("/auth/security-events").await;
    assert_eq!(status, StatusCode::OK);
    let events = events.as_array().unwrap();
    let kinds: Vec<&str> = events.iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["login_failed", "register"]);
    assert!(events[0]["createdAt"].as_str().unwrap() >= events[1]["createdAt"].as_str().unwrap());

    let (_, limited) = user.get("/auth/security-events?limit=1").await;
    assert_eq!(limited.as_array().unwrap().len(), 1);
    let (_, theirs) = other.get("/auth/security-events").await;
    let theirs: Vec<&str> = theirs.as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(theirs, ["register"]);
    let (status, _) = app.send(Method::GET, "/auth/security-events", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
