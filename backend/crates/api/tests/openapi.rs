//! The OpenAPI document and the Scalar reference are served publicly under `/api/v1`.

mod common;

use axum::http::{Method, StatusCode};
use common::TestApp;

#[tokio::test]
async fn openapi_document_is_served() {
    let app = TestApp::new().await;
    let (status, doc) = app.send(Method::GET, "/openapi.json", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(doc["info"]["title"], "Money You API");
    assert_eq!(doc["servers"][0]["url"], "/api/v1");
    assert!(doc["paths"]["/health"]["get"].is_object(), "health is documented");
    assert_eq!(doc["components"]["securitySchemes"]["bearer"]["scheme"], "bearer");
}

#[tokio::test]
async fn auth_routes_are_documented() {
    let app = TestApp::new().await;
    let (status, doc) = app.send(Method::GET, "/openapi.json", None, None).await;
    assert_eq!(status, StatusCode::OK);
    let paths = &doc["paths"];
    for (path, method) in [
        ("/auth/register", "post"),
        ("/auth/login", "post"),
        ("/auth/login/mfa", "post"),
        ("/auth/refresh", "post"),
        ("/auth/logout", "post"),
        ("/auth/me", "get"),
        ("/auth/sessions", "get"),
        ("/auth/sessions/{id}", "delete"),
        ("/auth/sessions/revoke-others", "post"),
        ("/auth/security-events", "get"),
        ("/auth/strong-auth", "post"),
        ("/auth/password", "post"),
        ("/auth/password/forgot", "post"),
        ("/auth/password/reset", "post"),
        ("/auth/verify-email", "post"),
        ("/auth/verify-email/resend", "post"),
        ("/auth/totp/setup", "post"),
        ("/auth/totp/confirm", "post"),
        ("/auth/totp/disable", "post"),
        ("/auth/recovery-codes/regenerate", "post"),
    ] {
        assert!(paths[path][method].is_object(), "{method} {path} is documented");
    }
    // Public endpoints carry no security requirement; signed-in ones use the bearer scheme.
    assert!(paths["/auth/login"]["post"]["security"].is_null());
    assert!(paths["/auth/me"]["get"]["security"][0]["bearer"].is_array());
    let schemas = &doc["components"]["schemas"];
    for name in ["LoginRequest", "TokenResponse", "MfaChallenge", "MeResponse", "MeUser", "DeviceSession"] {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

#[tokio::test]
async fn scalar_reference_is_served() {
    let app = TestApp::new().await;
    let (status, body) = app.send(Method::GET, "/docs", None, None).await;
    assert_eq!(status, StatusCode::OK);
    let html = body.as_str().expect("an HTML page");
    assert!(html.contains("<html"), "Scalar page");
}
