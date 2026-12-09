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
            ("/platforms", "post"),
            ("/platforms/{id}", "patch"),
            ("/platforms/{id}", "delete"),
            ("/instruments", "get"),
            ("/instruments/{id}", "get"),
            ("/instruments/{id}/prices", "get"),
        ],
    );
    let schemas = &doc["components"]["schemas"];
    for name in
        ["Platform", "CreatePlatform", "UpdatePlatform", "Instrument", "InstrumentQuote", "PriceBar", "PriceSeries"]
    {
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
        "PortfolioPeriod",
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
            ("/accounts/{account_id}/monthly-runs/{run}/skip-remaining", "post"),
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
        "PlanApprovalsSummary",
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
            ("/accounts/{account_id}/goals/{goal_id}", "delete"),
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
async fn risk_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/accounts/{account_id}/risk", "get"),
            ("/accounts/{account_id}/risk/rules", "get"),
            ("/accounts/{account_id}/risk/rules", "put"),
            ("/accounts/{account_id}/risk/rules", "delete"),
        ],
    );
    let schemas = &doc["components"]["schemas"];
    for name in ["RiskReport", "RiskRules", "PutRiskRules", "RiskRuleCheck", "RiskExposure", "RiskEmergencyFund"] {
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

#[tokio::test]
async fn agent_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/agent/settings", "get"),
            ("/agent/settings", "put"),
            ("/agent/pause", "post"),
            ("/agent/resume", "post"),
            ("/agent/hub", "get"),
            ("/agent/usage", "get"),
            ("/agent/automations", "get"),
            ("/agent/automations", "post"),
            ("/agent/automations/parse", "post"),
            ("/agent/automations/{id}", "get"),
            ("/agent/automations/{id}", "patch"),
            ("/agent/automations/{id}", "delete"),
            ("/agent/automations/{id}/toggle", "post"),
            ("/agent/automations/{id}/run", "post"),
            ("/agent/wakes", "get"),
            ("/agent/wakes", "post"),
            ("/agent/wakes/{id}", "patch"),
            ("/agent/wakes/{id}", "delete"),
            ("/agent/runs", "get"),
            ("/agent/runs", "post"),
            ("/agent/runs/{id}", "get"),
            ("/agent/reports", "get"),
            ("/agent/reports/{id}", "get"),
            ("/agent/reports/{id}/read", "post"),
            ("/agent/predictions", "get"),
            ("/agent/predictions/{id}/outcome", "post"),
            ("/agent/news", "get"),
            ("/agent/memory", "get"),
            ("/agent/memory", "post"),
            ("/agent/memory/{id}", "patch"),
            ("/agent/memory/{id}", "delete"),
            ("/agent/suggestions", "get"),
            ("/agent/suggestions/{id}/ignore", "post"),
            ("/agent/suggestions/{id}/apply", "post"),
            ("/agent/threads", "get"),
            ("/agent/threads", "post"),
            ("/agent/threads/{id}", "delete"),
            ("/agent/threads/{id}/messages", "get"),
            ("/agent/threads/{id}/messages", "post"),
        ],
    );
    let agent_paths = doc["paths"].as_object().expect("paths").keys().filter(|p| p.starts_with("/agent/")).count();
    assert_eq!(agent_paths, 28, "every agent path is listed above");
    // Pausing, a manual run, ignoring a proposal and opening a thread all work without a body.
    for (path, method) in [
        ("/agent/pause", "post"),
        ("/agent/runs", "post"),
        ("/agent/suggestions/{id}/ignore", "post"),
        ("/agent/threads", "post"),
    ] {
        assert_ne!(doc["paths"][path][method]["requestBody"]["required"], true, "{method} {path} body is optional");
    }
    let schemas = &doc["components"]["schemas"];
    for name in [
        "AgentSettings",
        "AgentHub",
        "AgentUsageMonth",
        "Automation",
        "AutomationDraft",
        "AutomationTrigger",
        "AutomationAction",
        "AutomationNotify",
        "AutomationSummary",
        "AgentWake",
        "AgentRun",
        "AgentRunDetail",
        "AgentReport",
        "AgentReportDetail",
        "AgentPredictions",
        "AgentNewsArticle",
        "AgentMemoryEntry",
        "AgentSuggestion",
        "AgentSuggestionApplied",
        "AgentThread",
        "AgentMessage",
        "AgentExchange",
    ] {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

/// The rule blocks are tagged by `type` with camelCase fields (`rename_all_fields`), as the API reads and writes them.
#[tokio::test]
async fn automation_rule_schemas_use_camel_case_fields() {
    let doc = openapi_doc().await;
    let schemas = &doc["components"]["schemas"];
    let variant = |schema: &str, tag: &str| -> Value {
        schemas[schema]["oneOf"]
            .as_array()
            .unwrap_or_else(|| panic!("{schema} is a oneOf"))
            .iter()
            .find(|v| v["properties"]["type"]["enum"][0] == tag)
            .unwrap_or_else(|| panic!("{schema} has a `{tag}` variant"))
            .clone()
    };
    for (schema, tag, field) in [
        ("AutomationTrigger", "price", "instrumentId"),
        ("AutomationTrigger", "price", "windowHours"),
        ("AutomationTrigger", "weight_drift", "thresholdPts"),
        ("AutomationTrigger", "weight_drift", "categoryKey"),
        ("AutomationTrigger", "news", "minImpact"),
        ("AutomationTrigger", "news", "instrumentIds"),
        ("AutomationAction", "report", "maxLines"),
        ("AutomationAction", "notify", "maxLines"),
    ] {
        let props = &variant(schema, tag)["properties"];
        assert!(props[field].is_object(), "{schema} `{tag}` has `{field}`: {props}");
    }
    variant("AutomationAction", "suggest_rebalance");
    let notify = &schemas["AutomationNotify"]["properties"];
    assert!(notify["quietHoursFallback"].is_object() && notify["maxLines"].is_object(), "{notify}");
}

#[tokio::test]
async fn households_routes_are_documented() {
    let doc = openapi_doc().await;
    assert_documented(
        &doc,
        &[
            ("/household", "get"),
            ("/household", "patch"),
            ("/household/persons", "post"),
            ("/accounts", "get"),
            ("/accounts", "post"),
            ("/accounts/{account_id}", "get"),
            ("/accounts/{account_id}", "patch"),
            ("/accounts/{account_id}/close", "post"),
            ("/accounts/{account_id}/child-policy", "get"),
            ("/accounts/{account_id}/child-policy", "put"),
            ("/accounts/{account_id}/audit", "get"),
            ("/accounts/{account_id}/members", "get"),
            ("/accounts/{account_id}/grants/{grant_id}", "patch"),
            ("/accounts/{account_id}/grants/{grant_id}", "delete"),
            ("/accounts/{account_id}/shares", "get"),
            ("/accounts/{account_id}/shares", "put"),
            ("/accounts/{account_id}/invitations", "get"),
            ("/accounts/{account_id}/invitations", "post"),
            ("/accounts/{account_id}/invitations/{invitation_id}", "delete"),
            ("/invitations/{token}/accept", "post"),
            ("/invitations/{token}/decline", "post"),
            ("/approvals", "get"),
            ("/approvals/{id}", "get"),
            ("/approvals/{id}/decide", "post"),
            ("/me/preferences", "get"),
            ("/me/preferences", "patch"),
            ("/notifications", "get"),
            ("/notifications/read-all", "post"),
            ("/notifications/{id}/read", "post"),
        ],
    );
    // The invitation preview is public: no security requirement.
    let preview = &doc["paths"]["/invitations/{token}"]["get"];
    assert!(preview.is_object(), "GET /invitations/{{token}} is documented");
    assert!(preview["security"].is_null(), "the invitation preview is public");
    // Writes that may need the other holders answer 202 with the approval request.
    for (path, method) in [
        ("/accounts/{account_id}/close", "post"),
        ("/accounts/{account_id}/child-policy", "put"),
        ("/accounts/{account_id}/grants/{grant_id}", "patch"),
        ("/accounts/{account_id}/shares", "put"),
    ] {
        assert_eq!(
            doc["paths"][path][method]["responses"]["202"]["content"]["application/json"]["schema"]["$ref"],
            "#/components/schemas/Approval",
            "{method} {path} 202 is an approval request"
        );
    }
    let schemas = &doc["components"]["schemas"];
    for name in [
        "Household",
        "HouseholdPerson",
        "HouseholdPersonRef",
        "Account",
        "ChildPolicy",
        "ChildPolicyDetail",
        "AccountAuditEvent",
        "AccountMember",
        "OwnershipShares",
        "UpdateGrant",
        "Invitation",
        "CreatedInvitation",
        "InvitationPreview",
        "Approval",
        "ApprovalDecision",
        "UserPreferences",
        "Notification",
    ] {
        assert!(schemas[name].is_object(), "schema {name}");
    }
}

/// Every `.route(...)` registered under `src/routes`, with its methods, appears in the document.
#[tokio::test]
async fn every_route_is_documented() {
    let doc = openapi_doc().await;
    let routes = routes_in(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/routes"));
    // The scan sees chained methods and every module (guards against a parser that finds nothing).
    for known in [("/household", "patch"), ("/health", "get"), ("/agent/threads/{id}/messages", "post")] {
        assert!(routes.iter().any(|(p, m)| (p.as_str(), m.as_str()) == known), "scan finds {known:?}");
    }
    let mut missing = Vec::new();
    for (path, method) in routes {
        if !doc["paths"][&path][&method].is_object() {
            missing.push(format!("{method} {path}"));
        }
    }
    assert!(missing.is_empty(), "undocumented routes: {missing:#?}");
}

/// `(path, method)` for each `.route("path", get(..).post(..))` in the Rust files under `dir`.
fn routes_in(dir: &std::path::Path) -> Vec<(String, String)> {
    const METHODS: [&str; 5] = ["get", "post", "put", "patch", "delete"];
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).expect("routes dir") {
        let path = entry.expect("dir entry").path();
        if path.is_dir() {
            out.extend(routes_in(&path));
            continue;
        }
        if path.extension().is_none_or(|e| e != "rs") {
            continue;
        }
        let src = std::fs::read_to_string(&path).expect("source file");
        for (start, _) in src.match_indices(".route(\"") {
            let args = &src[start + ".route(".len()..];
            // The call's arguments, up to the parenthesis that closes `.route(`.
            let mut depth = 1;
            let end = args
                .char_indices()
                .find_map(|(i, c)| {
                    match c {
                        '(' => depth += 1,
                        ')' => depth -= 1,
                        _ => {}
                    }
                    (depth == 0).then_some(i)
                })
                .expect("closed .route(");
            let args = &args[..end];
            let route = args[1..].split('"').next().expect("route path").to_owned();
            let bytes = args.as_bytes();
            for method in METHODS {
                for (i, _) in args.match_indices(&format!("{method}(")) {
                    let standalone = i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_');
                    if standalone {
                        out.push((route.clone(), method.to_owned()));
                    }
                }
            }
        }
    }
    out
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
