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
async fn scalar_reference_is_served() {
    let app = TestApp::new().await;
    let (status, body) = app.send(Method::GET, "/docs", None, None).await;
    assert_eq!(status, StatusCode::OK);
    let html = body.as_str().expect("an HTML page");
    assert!(html.contains("<html"), "Scalar page");
}
