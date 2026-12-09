mod common;

use std::collections::HashMap;

use axum::http::StatusCode;
use common::{Client, TestApp};
use entity::{asset_categories, audit_events};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use uuid::Uuid;

async fn categories(app: &TestApp, account_id: Uuid) -> HashMap<String, Uuid> {
    asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .all(&app.db)
        .await
        .unwrap()
        .into_iter()
        .map(|c| (c.key, c.id))
        .collect()
}

async fn holding(c: &Client<'_>, category: Uuid, name: &str, value: f64) {
    let (status, body) = c
        .post(
            &c.acct("/holdings"),
            json!({ "kind": "manual", "name": name, "categoryId": category, "manualValue": value }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

/// 6.000 cash, 3.200 ETF, 800 crypto (8%), no other roles.
async fn portfolio(app: &TestApp, c: &Client<'_>) {
    let cats = categories(app, c.account_id).await;
    holding(c, cats["liquidita"], "Conto", 6000.0).await;
    holding(c, cats["etf-core"], "ETF World", 3200.0).await;
    holding(c, cats["crypto"], "Bitcoin", 800.0).await;
}

/// Monthly expenses of 2.000 €: 500 € of rent + 1.500 € of variable budget.
async fn budget(c: &Client<'_>) {
    let month = chrono::Utc::now().format("%Y-%m").to_string();
    let (status, body) =
        c.put(&c.acct(&format!("/budget/{month}")), json!({ "expectedIncome": 3000, "variableBudget": 1500 })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = c
        .post(
            &c.acct("/recurring-costs"),
            json!({ "costGroup": "home", "label": "Affitto", "amount": 500, "frequency": "monthly", "dueDay": 1 }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}

fn check<'v>(report: &'v Value, id: &str) -> Option<&'v Value> {
    report["checks"].as_array().unwrap().iter().find(|c| c["id"] == id)
}

fn exposure<'v>(report: &'v Value, role: &str) -> Option<&'v Value> {
    report["exposure"].as_array().unwrap().iter().find(|e| e["role"] == role)
}

#[tokio::test]
async fn report_follows_the_default_rules() {
    let app = TestApp::new().await;
    let c = app.register("Rischio").await;
    portfolio(&app, &c).await;

    let (status, r) = c.get(&c.acct("/risk")).await;
    assert_eq!(status, StatusCode::OK, "{r}");
    assert_eq!(r["rules"]["isDefault"], true);
    assert_eq!(r["rules"]["canEdit"], true);
    assert_eq!(r["total"], 10000.0);
    // (3200 × 6 + 800 × 10) / 10000 = 2,72 → 2,7: below the default profile 4–6.
    assert_eq!(r["score"]["value"], 2.7);
    assert_eq!(r["score"]["position"], "below");

    let crypto = check(&r, "role:crypto").unwrap();
    assert_eq!(
        (crypto["current"].as_f64(), crypto["limit"].as_f64(), crypto["ok"].as_bool()),
        (Some(8.0), Some(5.0), Some(false))
    );
    assert_eq!(crypto["categoryKey"], "crypto");
    // Limited roles are checked even when nothing is held in them (H13): Tematici 0% ≤ 15%.
    let thematic = check(&r, "role:thematic").unwrap();
    assert_eq!((thematic["current"].as_f64(), thematic["ok"].as_bool()), (Some(0.0), Some(true)));
    assert!(thematic["categoryKey"].is_null());
    let single = check(&r, "single_holding").unwrap();
    assert_eq!((single["current"].as_f64(), single["holdingName"].as_str()), (Some(60.0), Some("Conto")));
    assert_eq!(single["ok"], false);

    // Exposure: held roles by value with one decimal, plus the limited ones (trading at 0).
    assert_eq!(r["exposure"][0]["role"], "cash");
    assert_eq!(exposure(&r, "equity").unwrap()["pct"], 32.0);
    assert_eq!(exposure(&r, "trading").unwrap()["pct"], 0.0);
    assert_eq!(exposure(&r, "trading").unwrap()["maxPct"], 5.0);

    // No budget: the emergency fund cannot be measured.
    let emergency = check(&r, "emergency_fund").unwrap();
    assert!(emergency["current"].is_null() && emergency["ok"].is_null(), "{emergency}");
    assert_eq!(r["emergency"]["source"], "cash");
}

#[tokio::test]
async fn edited_rules_drive_the_report_and_can_be_reset() {
    let app = TestApp::new().await;
    let c = app.register("Regole").await;
    portfolio(&app, &c).await;
    budget(&c).await;

    let (_, r) = c.get(&c.acct("/risk")).await;
    // 6000 cash / 2000 € a month = 3 months, under the default 6.
    assert_eq!(r["emergency"]["monthlyExpenses"], 2000.0);
    assert_eq!(r["emergency"]["coveredMonths"], 3.0);
    assert_eq!(r["emergency"]["target"], 12000.0);
    assert_eq!(check(&r, "emergency_fund").unwrap()["ok"], false);

    let (status, rules) = c
        .put(
            &c.acct("/risk/rules"),
            json!({
                "emergencyFundMonths": 3,
                "maxSingleHoldingPct": null,
                "profileMin": 2,
                "profileMax": 5,
                "roleLimits": [{ "role": "crypto", "maxPct": 10 }, { "role": "bond", "maxPct": 40 }, { "role": "thematic", "maxPct": null }]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{rules}");
    assert_eq!(rules["isDefault"], false);
    assert_eq!(rules["emergencyFundMonths"], 3.0);
    assert_eq!(rules["updatedBy"]["displayName"], "Regole");
    let limit =
        |role: &str| rules["roleLimits"].as_array().unwrap().iter().find(|l| l["role"] == role).unwrap().clone();
    assert_eq!(limit("crypto")["maxPct"], 10.0);
    assert_eq!(limit("crypto")["defaultMaxPct"], 5.0);
    assert!(limit("thematic")["maxPct"].is_null(), "left out = no limit");
    assert!(limit("trading")["maxPct"].is_null());

    let (_, r) = c.get(&c.acct("/risk")).await;
    assert_eq!(check(&r, "emergency_fund").unwrap()["ok"], true);
    assert_eq!(check(&r, "role:crypto").unwrap()["ok"], true);
    assert!(check(&r, "role:bond").is_some());
    assert!(check(&r, "role:thematic").is_none());
    assert!(check(&r, "single_holding").is_none());
    assert_eq!(r["score"]["position"], "within");
    assert!(exposure(&r, "bond").is_some(), "a limited role shows in the exposure");

    let audits = audit_events::Entity::find()
        .filter(audit_events::Column::AccountId.eq(c.account_id))
        .filter(audit_events::Column::Action.eq("risk.rules_updated"))
        .all(&app.db)
        .await
        .unwrap();
    assert_eq!(audits.len(), 1);

    // "Ripristina predefiniti".
    let (status, rules) = c.delete(&c.acct("/risk/rules")).await;
    assert_eq!(status, StatusCode::OK, "{rules}");
    assert_eq!(rules["isDefault"], true);
    assert_eq!(rules["emergencyFundMonths"], 6.0);
    let (_, r) = c.get(&c.acct("/risk")).await;
    assert_eq!(check(&r, "role:crypto").unwrap()["limit"], 5.0);
}

#[tokio::test]
async fn rules_are_validated() {
    let app = TestApp::new().await;
    let c = app.register("Valida").await;
    let base = json!({ "emergencyFundMonths": 6, "maxSingleHoldingPct": 50, "profileMin": 4, "profileMax": 6, "roleLimits": [] });
    for (patch, field) in [
        (json!({ "emergencyFundMonths": 40 }), "emergencyFundMonths"),
        (json!({ "maxSingleHoldingPct": 120 }), "maxSingleHoldingPct"),
        (json!({ "profileMin": 7 }), "profileMin"),
        (json!({ "profileMax": 11 }), "profileMax"),
        (json!({ "roleLimits": [{ "role": "azioni", "maxPct": 5 }] }), "roleLimits"),
        (json!({ "roleLimits": [{ "role": "crypto", "maxPct": 5 }, { "role": "crypto", "maxPct": 6 }] }), "roleLimits"),
        (json!({ "roleLimits": [{ "role": "crypto", "maxPct": -1 }] }), "roleLimits"),
    ] {
        let mut body = base.clone();
        for (k, v) in patch.as_object().unwrap() {
            body[k] = v.clone();
        }
        let (status, err) = c.put(&c.acct("/risk/rules"), body).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{patch}: {err}");
        assert!(err["error"]["details"][field].is_array(), "{patch}: {err}");
    }
}

#[tokio::test]
async fn only_account_managers_edit_rules() {
    let app = TestApp::new().await;
    let owner = app.register("Titolare").await;
    let viewer = app.register("Commercialista").await;
    let stranger = app.register("Estraneo").await;
    let (_, inv) = owner.post(&owner.acct("/invitations"), json!({ "email": viewer.email, "role": "viewer" })).await;
    let token = inv["token"].as_str().unwrap();
    let (status, _) = viewer.post(&format!("/invitations/{token}/accept"), json!({})).await;
    assert_eq!(status, StatusCode::OK);

    let (status, rules) = viewer.get(&owner.acct("/risk/rules")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(rules["canEdit"], false);
    let (status, _) = viewer.get(&owner.acct("/risk")).await;
    assert_eq!(status, StatusCode::OK, "viewers see balances by default");
    let body = json!({ "emergencyFundMonths": 3, "maxSingleHoldingPct": 50, "profileMin": 4, "profileMax": 6 });
    let (status, err) = viewer.put(&owner.acct("/risk/rules"), body.clone()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["message"], "account.manage");
    let (status, _) = viewer.delete(&owner.acct("/risk/rules")).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = stranger.get(&owner.acct("/risk")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = owner.put(&owner.acct("/risk/rules"), body).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn emergency_goal_and_risk_rule_share_one_definition() {
    let app = TestApp::new().await;
    let c = app.register("Fondo").await;
    portfolio(&app, &c).await;
    budget(&c).await;

    let (status, goal) = c
        .post(
            &c.acct("/goals"),
            json!({ "name": "Fondo emergenza", "kind": "emergency_fund", "targetAmount": 3000, "savedAmount": 3000, "holdingPolicy": "liquid" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{goal}");
    let goal_id = goal["id"].as_str().unwrap().to_owned();
    // The target is 6 months × 2.000 €, not the 3.000 typed: not reached.
    assert_eq!(goal["targetAmount"], 12000.0);
    assert_eq!(goal["targetSource"], "emergency_rule");
    assert_eq!(goal["targetMonths"], 6.0);
    assert_eq!(goal["projection"]["progressPct"], 25.0);
    assert!(goal["achievedAt"].is_null());

    // Rischio counts the goal's money: 3.000 / 2.000 = 1,5 months.
    let (_, r) = c.get(&c.acct("/risk")).await;
    assert_eq!(r["emergency"]["source"], "goal");
    assert_eq!(r["emergency"]["goalId"], goal_id.as_str());
    assert_eq!(r["emergency"]["coveredMonths"], 1.5);
    assert_eq!(r["emergency"]["target"], goal["targetAmount"]);
    assert_eq!(check(&r, "emergency_fund").unwrap()["goalId"], goal_id.as_str());

    // Lowering the rule to 1 month makes both say "reached".
    let (status, _) = c
        .put(
            &c.acct("/risk/rules"),
            json!({ "emergencyFundMonths": 1, "maxSingleHoldingPct": 50, "profileMin": 4, "profileMax": 6 }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, goal) = c.get(&c.acct(&format!("/goals/{goal_id}"))).await;
    assert_eq!(goal["targetAmount"], 2000.0);
    assert_eq!(goal["projection"]["status"], "reached");
    assert!(goal["achievedAt"].is_string());
    let (_, r) = c.get(&c.acct("/risk")).await;
    assert_eq!(check(&r, "emergency_fund").unwrap()["ok"], true);

    // The target follows the rule: editing it on the goal is refused, other fields are fine.
    let (status, err) = c.patch(&c.acct(&format!("/goals/{goal_id}")), json!({ "targetAmount": 5000 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err["error"]["details"]["targetAmount"][0]["code"], "follows_risk_rule");
    let (status, _) = c.patch(&c.acct(&format!("/goals/{goal_id}")), json!({ "name": "Cuscinetto" })).await;
    assert_eq!(status, StatusCode::OK);
}
