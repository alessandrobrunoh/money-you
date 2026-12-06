//! The OpenAPI document and the Scalar reference are served publicly under `/api/v1`.

mod common;

use axum::http::{Method, StatusCode};
use common::TestApp;
use serde_json::Value;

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

/// Every listed operation is documented, signed in with the bearer scheme, and its 4xx answers use the error body.
fn assert_documented(doc: &Value, operations: &[(&str, &str)]) {
    let paths = &doc["paths"];
    for (path, method) in operations {
        let op = &paths[*path][*method];
        assert!(op.is_object(), "{method} {path} is documented");
        assert!(op["security"][0]["bearer"].is_array(), "{method} {path} needs the bearer scheme");
        let responses = op["responses"].as_object().expect("responses");
        for (status, response) in responses.iter().filter(|(status, _)| status.starts_with('4')) {
            assert_eq!(
                response["content"]["application/json"]["schema"]["$ref"], "#/components/schemas/ErrorResponse",
                "{method} {path} {status} uses the error body"
            );
        }
    }
}

async fn openapi_doc() -> Value {
    let app = TestApp::new().await;
    let (status, doc) = app.send(Method::GET, "/openapi.json", None, None).await;
    assert_eq!(status, StatusCode::OK);
    doc
}

#[tokio::test]
async fn catalog_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/platforms", "get"),
            ("/instruments", "get"),
            ("/instruments/{id}", "get"),
            ("/instruments/{id}/prices", "get"),
        ],
    );
    let schemas = &doc["components"]["schemas"];
    for name in ["Platform", "Instrument", "InstrumentQuote", "PriceBar", "PriceSeries"] {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

#[tokio::test]
async fn portfolio_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/accounts/{account_id}/portfolio", "get"),
            ("/accounts/{account_id}/portfolio/history", "get"),
            ("/accounts/{account_id}/portfolio/snapshots", "post"),
            ("/accounts/{account_id}/categories", "get"),
            ("/accounts/{account_id}/categories", "post"),
            ("/accounts/{account_id}/categories/{id}", "patch"),
            ("/accounts/{account_id}/categories/{id}", "delete"),
            ("/accounts/{account_id}/connections", "get"),
            ("/accounts/{account_id}/connections", "post"),
            ("/accounts/{account_id}/connections/{id}", "patch"),
            ("/accounts/{account_id}/connections/{id}", "delete"),
            ("/accounts/{account_id}/connections/{id}/sync", "post"),
            ("/accounts/{account_id}/holdings", "get"),
            ("/accounts/{account_id}/holdings", "post"),
            ("/accounts/{account_id}/holdings/{id}", "get"),
            ("/accounts/{account_id}/holdings/{id}", "patch"),
            ("/accounts/{account_id}/holdings/{id}", "delete"),
            ("/accounts/{account_id}/transactions", "get"),
            ("/accounts/{account_id}/transactions", "post"),
            ("/accounts/{account_id}/transactions/{id}/reverse", "post"),
            ("/accounts/{account_id}/recurring-investments", "get"),
            ("/accounts/{account_id}/recurring-investments", "post"),
            ("/accounts/{account_id}/recurring-investments/{id}", "patch"),
            ("/accounts/{account_id}/recurring-investments/{id}", "delete"),
            ("/accounts/{account_id}/alerts", "get"),
            ("/accounts/{account_id}/alerts", "post"),
            ("/accounts/{account_id}/alerts/{id}", "patch"),
            ("/accounts/{account_id}/alerts/{id}", "delete"),
            ("/accounts/{account_id}/imports", "get"),
            ("/accounts/{account_id}/imports", "post"),
            ("/accounts/{account_id}/imports/csv", "post"),
            ("/accounts/{account_id}/imports/{id}", "get"),
            ("/accounts/{account_id}/imports/{id}/confirm", "post"),
            ("/accounts/{account_id}/imports/{id}/reject", "post"),
            ("/accounts/{account_id}/taxes", "get"),
        ],
    );
    // The reversal body is optional.
    let reverse = &doc["paths"]["/accounts/{account_id}/transactions/{id}/reverse"]["post"];
    assert_ne!(reverse["requestBody"]["required"], true, "the reversal body is optional");
    let schemas = &doc["components"]["schemas"];
    for name in [
        "PortfolioSummary",
        "PortfolioHistory",
        "PortfolioSnapshot",
        "AssetCategory",
        "PortfolioConnection",
        "Holding",
        "HoldingDetail",
        "PortfolioTransaction",
        "TransactionPage",
        "RecordedTransaction",
        "RecurringInvestment",
        "PriceAlert",
        "PortfolioImport",
        "ImportRow",
        "CsvDetection",
        "TaxReport",
        "TaxRegime",
        "TaxLossPool",
    ] {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

#[tokio::test]
async fn plans_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/accounts/{account_id}/plans", "get"),
            ("/accounts/{account_id}/plans", "post"),
            ("/accounts/{account_id}/plans/{plan_id}", "get"),
            ("/accounts/{account_id}/plans/{plan_id}", "patch"),
            ("/accounts/{account_id}/plans/{plan_id}", "delete"),
            ("/accounts/{account_id}/plans/{plan_id}/targets", "put"),
            ("/accounts/{account_id}/plans/{plan_id}/items", "put"),
            ("/accounts/{account_id}/plans/{plan_id}/diff", "get"),
            ("/accounts/{account_id}/plans/{plan_id}/submit", "post"),
            ("/accounts/{account_id}/plans/{plan_id}/approve", "post"),
            ("/accounts/{account_id}/plans/{plan_id}/reject", "post"),
            ("/accounts/{account_id}/plans/{plan_id}/withdraw", "post"),
            ("/accounts/{account_id}/monthly-runs", "get"),
            ("/accounts/{account_id}/monthly-runs/current", "get"),
            ("/accounts/{account_id}/monthly-runs/{run}", "get"),
            ("/accounts/{account_id}/monthly-runs/{run}/items", "post"),
            ("/accounts/{account_id}/monthly-runs/{run}/items/{item_id}", "patch"),
            ("/accounts/{account_id}/monthly-runs/{run}/close", "post"),
            ("/accounts/{account_id}/rebalance/preview", "post"),
            ("/accounts/{account_id}/rebalance/apply", "post"),
        ],
    );
    let schemas = &doc["components"]["schemas"];
    for name in [
        "PlanSummary",
        "PlanItem",
        "PlanDetail",
        "PlanDiff",
        "PlanApproval",
        "MonthlyRun",
        "MonthlyRunItem",
        "RebalancePreview",
        "RebalanceMode",
        "Allocation",
    ] {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

#[tokio::test]
async fn goals_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/goals", "get"),
            ("/accounts/{account_id}/goals", "get"),
            ("/accounts/{account_id}/goals", "post"),
            ("/accounts/{account_id}/goals/{goal_id}", "get"),
            ("/accounts/{account_id}/goals/{goal_id}", "patch"),
            ("/accounts/{account_id}/goals/{goal_id}/archive", "post"),
            ("/accounts/{account_id}/goals/{goal_id}/funding", "put"),
            ("/accounts/{account_id}/goals/{goal_id}/contributions", "get"),
            ("/accounts/{account_id}/goals/{goal_id}/contributions", "post"),
        ],
    );
    let schemas = &doc["components"]["schemas"];
    for name in ["Goal", "GoalDetail", "GoalList", "GoalCoherence", "GoalProjection", "GoalStatus", "GoalContribution"]
    {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

#[tokio::test]
async fn budget_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/accounts/{account_id}/budget/{month}", "get"),
            ("/accounts/{account_id}/budget/{month}", "put"),
            ("/accounts/{account_id}/budget/{month}/days", "get"),
            ("/accounts/{account_id}/budget/categories", "get"),
            ("/accounts/{account_id}/budget/categories", "post"),
            ("/accounts/{account_id}/budget/categories/{id}", "patch"),
            ("/accounts/{account_id}/budget/categories/{id}", "delete"),
            ("/accounts/{account_id}/expenses", "get"),
            ("/accounts/{account_id}/expenses", "post"),
            ("/accounts/{account_id}/expenses/{id}", "patch"),
            ("/accounts/{account_id}/expenses/{id}", "delete"),
            ("/accounts/{account_id}/recurring-costs", "get"),
            ("/accounts/{account_id}/recurring-costs", "post"),
            ("/accounts/{account_id}/recurring-costs/calendar", "get"),
            ("/accounts/{account_id}/recurring-costs/{id}", "patch"),
            ("/accounts/{account_id}/recurring-costs/{id}", "delete"),
            ("/accounts/{account_id}/loans", "get"),
            ("/accounts/{account_id}/loans", "post"),
            ("/accounts/{account_id}/loans/{id}", "get"),
            ("/accounts/{account_id}/loans/{id}", "patch"),
            ("/accounts/{account_id}/loans/{id}", "delete"),
            ("/accounts/{account_id}/loans/{id}/schedule", "get"),
        ],
    );
    let schemas = &doc["components"]["schemas"];
    for name in
        ["BudgetSummary", "BudgetCategory", "Expense", "RecurringCost", "RecurringCalendar", "Loan", "LoanSchedule"]
    {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

/// Handlers share names across modules (`list`, `create`…); their operation ids must not collide.
#[tokio::test]
async fn operation_ids_are_unique() {
    let doc = openapi_doc().await;
    let mut seen = std::collections::HashSet::new();
    for (path, item) in doc["paths"].as_object().expect("paths") {
        for (method, op) in item.as_object().expect("path item") {
            if let Some(id) = op["operationId"].as_str() {
                assert!(seen.insert(id.to_owned()), "operationId `{id}` of {method} {path} is used twice");
            }
        }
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
