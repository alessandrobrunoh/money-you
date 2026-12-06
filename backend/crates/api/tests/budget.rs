mod common;

use axum::http::StatusCode;
use chrono::Utc;
use entity::{persons, plan_versions};
use rust_decimal::Decimal;
use sea_orm::{ActiveModelTrait, Set};
use serde_json::{Value, json};
use uuid::Uuid;

use common::{Client, TestApp};

#[track_caller]
fn assert_money(v: &Value, expected: f64) {
    let got = v.as_f64().unwrap_or_else(|| panic!("not a number: {v}"));
    assert!((got - expected).abs() < 0.001, "expected {expected}, got {got}");
}

async fn insert_active_plan(app: &TestApp, account_id: Uuid, monthly_amount: i64) {
    plan_versions::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        number: Set(1),
        name: Set("Piano attivo".into()),
        note: Set(None),
        status: Set("active".into()),
        monthly_amount: Set(Decimal::from(monthly_amount)),
        tolerance_pts: Set(Decimal::from(2)),
        effective_from: Set(None),
        effective_to: Set(None),
        based_on_id: Set(None),
        created_by: Set(None),
        created_at: Set(Utc::now().into()),
        ..Default::default()
    }
    .insert(&app.db)
    .await
    .unwrap();
}

/// Put `guest` in `owner`'s household with a viewer grant on `owner`'s personal account.
async fn grant_viewer(app: &TestApp, owner: &Client<'_>, guest: &Client<'_>) {
    let user_id: Uuid = guest.me["user"]["id"].as_str().unwrap().parse().unwrap();
    let person = persons::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(owner.household_id),
        user_id: Set(Some(user_id)),
        display_name: Set("Ospite".into()),
        initials: Set("O".into()),
        color: Set("primary".into()),
        kind: Set("adult".into()),
        household_role: Set("member".into()),
        birth_date: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&app.db)
    .await
    .unwrap();
    api::domain::setup::grant(&app.db, owner.account_id, person.id, "viewer", Some(owner.person_id)).await.unwrap();
}

async fn create(client: &Client<'_>, path: &str, body: Value) -> Value {
    let (status, res) = client.post(&client.acct(path), body).await;
    assert_eq!(status, StatusCode::CREATED, "POST {path} failed: {res}");
    res
}

#[tokio::test]
async fn month_summary_falls_back_and_computes_available_for_plan() {
    let app = TestApp::new().await;
    let a = app.register("Giulia Budget").await;

    // Nothing set yet: zeros.
    let (status, empty) = a.get(&a.acct("/budget/2025-03")).await;
    assert_eq!(status, StatusCode::OK, "{empty}");
    assert_eq!(empty["settingsSource"], "default");
    assert_money(&empty["expectedIncome"], 0.0);
    assert_money(&empty["availableForPlan"], 0.0);

    let (status, jan) =
        a.put(&a.acct("/budget/2025-01"), json!({ "expectedIncome": 2480, "variableBudget": 1450 })).await;
    assert_eq!(status, StatusCode::OK, "{jan}");
    assert_eq!(jan["settingsSource"], "month");

    create(
        &a,
        "/recurring-costs",
        json!({ "costGroup": "home", "label": "Affitto", "amount": 650, "frequency": "monthly", "dueDay": 1 }),
    )
    .await;
    create(&a, "/recurring-costs", json!({ "costGroup": "insurance", "label": "Assicurazione casa", "amount": 180, "frequency": "annual", "dueMonths": [3] })).await;
    create(&a, "/recurring-costs", json!({ "costGroup": "taxes", "label": "Acconti", "amount": 100, "frequency": "quarterly", "dueMonths": [3, 6, 9, 12] })).await;
    create(
        &a,
        "/recurring-costs",
        json!({ "costGroup": "other", "label": "Sospeso", "amount": 999, "frequency": "monthly", "active": false }),
    )
    .await;

    let food =
        create(&a, "/budget/categories", json!({ "label": "Cibo e spesa", "icon": "restaurant", "monthlyCap": 400 }))
            .await;
    create(&a, "/budget/categories", json!({ "label": "Svago", "monthlyCap": 140 })).await;
    create(
        &a,
        "/expenses",
        json!({ "day": "2025-03-05", "amount": 312, "description": "Spesa", "budgetCategoryId": food["id"] }),
    )
    .await;
    create(&a, "/expenses", json!({ "day": "2025-03-10", "amount": 50, "description": "Varie" })).await;
    create(&a, "/expenses", json!({ "day": "2025-04-01", "amount": 70, "description": "Fuori mese" })).await;

    // March inherits January's income and budget; fixed costs include the annual and quarterly items.
    let (status, mar) = a.get(&a.acct("/budget/2025-03")).await;
    assert_eq!(status, StatusCode::OK, "{mar}");
    assert_eq!(mar["settingsSource"], "inherited");
    assert_eq!(mar["settingsFrom"], "2025-01");
    assert_money(&mar["expectedIncome"], 2480.0);
    assert_money(&mar["variableBudget"], 1450.0);
    assert_money(&mar["fixedCostsTotal"], 930.0);
    assert_eq!(mar["fixedCosts"].as_array().unwrap().len(), 3);
    assert_money(&mar["totalSpent"], 362.0);
    assert_money(&mar["uncategorizedSpent"], 50.0);
    assert_money(&mar["remainingBudget"], 1088.0);
    assert_money(&mar["categoriesCapTotal"], 540.0);
    assert_money(&mar["unallocatedBudget"], 910.0);
    let cats = mar["categories"].as_array().unwrap();
    let food_usage = cats.iter().find(|c| c["id"] == food["id"]).unwrap();
    assert_money(&food_usage["spent"], 312.0);
    assert_eq!(food_usage["status"], "warning");
    // D5: 2480 − 930 − 1450 = 100, no active plan yet.
    assert_money(&mar["availableForPlan"], 100.0);
    assert!(mar["activePlan"].is_null());
    assert_money(&mar["planGap"], 100.0);
    assert_eq!(mar["planExceedsAvailable"], false);
    assert_eq!(mar["daysInMonth"], 31);
    assert_eq!(mar["daysPassed"], 31);

    // February: only the monthly rent.
    let (_, feb) = a.get(&a.acct("/budget/2025-02")).await;
    assert_money(&feb["fixedCostsTotal"], 650.0);
    assert_money(&feb["availableForPlan"], 380.0);

    // An active plan asking 1000 €/month does not fit in the 100 € available.
    insert_active_plan(&app, a.account_id, 1000).await;
    let (_, mar) = a.get(&a.acct("/budget/2025-03")).await;
    assert_money(&mar["planMonthlyAmount"], 1000.0);
    assert_money(&mar["planGap"], -900.0);
    assert_eq!(mar["planExceedsAvailable"], true);
    assert_eq!(mar["activePlan"]["name"], "Piano attivo");

    // Daily series: cumulative spending against the linear pace.
    let (status, days) = a.get(&a.acct("/budget/2025-03/days")).await;
    assert_eq!(status, StatusCode::OK, "{days}");
    let points = days["days"].as_array().unwrap();
    assert_eq!(points.len(), 31);
    assert_eq!(points[4]["date"], "2025-03-05");
    assert_money(&points[4]["spent"], 312.0);
    assert_money(&points[9]["cumulative"], 362.0);
    assert_money(&points[30]["pace"], 1450.0);
    assert_eq!(points[30]["future"], false);
    assert_money(&days["projectedSpent"], 362.0);

    // Bad input.
    let (status, _) = a.get(&a.acct("/budget/marzo")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = a.put(&a.acct("/budget/2025-01"), json!({ "expectedIncome": -1, "variableBudget": 0 })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn categories_and_expenses() {
    let app = TestApp::new().await;
    let a = app.register("Marco Spese").await;

    let cat = create(&a, "/budget/categories", json!({ "label": "Trasporti", "monthlyCap": 200 })).await;
    assert_eq!(cat["icon"], "category");
    let id = cat["id"].as_str().unwrap();
    let (status, patched) = a.patch(&a.acct(&format!("/budget/categories/{id}")), json!({ "monthlyCap": 250 })).await;
    assert_eq!(status, StatusCode::OK);
    assert_money(&patched["monthlyCap"], 250.0);
    let (_, list) = a.get(&a.acct("/budget/categories")).await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    let exp = create(
        &a,
        "/expenses",
        json!({ "day": "2025-05-03", "amount": 48.5, "description": "Benzina", "budgetCategoryId": id }),
    )
    .await;
    assert_eq!(exp["source"], "manual");
    let exp_id = exp["id"].as_str().unwrap();
    let (_, by_cat) = a.get(&a.acct(&format!("/expenses?month=2025-05&category={id}"))).await;
    assert_eq!(by_cat.as_array().unwrap().len(), 1);
    let (_, other_month) = a.get(&a.acct("/expenses?month=2025-06")).await;
    assert!(other_month.as_array().unwrap().is_empty());

    // Explicit null unlinks the category.
    let (status, unlinked) =
        a.patch(&a.acct(&format!("/expenses/{exp_id}")), json!({ "budgetCategoryId": null })).await;
    assert_eq!(status, StatusCode::OK);
    assert!(unlinked["budgetCategoryId"].is_null());
    let (_, none) = a.get(&a.acct("/expenses?category=none")).await;
    assert_eq!(none.as_array().unwrap().len(), 1);

    // Deleting a category keeps its expenses, uncategorised.
    a.patch(&a.acct(&format!("/expenses/{exp_id}")), json!({ "budgetCategoryId": id, "amount": 50 })).await;
    let (status, _) = a.delete(&a.acct(&format!("/budget/categories/{id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, all) = a.get(&a.acct("/expenses")).await;
    assert_eq!(all.as_array().unwrap().len(), 1);
    assert!(all[0]["budgetCategoryId"].is_null());
    assert_money(&all[0]["amount"], 50.0);

    // Validation and unknown references.
    let (status, _) =
        a.post(&a.acct("/expenses"), json!({ "day": "2025-05-03", "amount": -5, "description": "x" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .post(&a.acct("/expenses"), json!({ "day": "2025-05-03", "amount": 5, "description": "x", "source": "bank" }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, _) = a
        .post(
            &a.acct("/expenses"),
            json!({ "day": "2025-05-03", "amount": 5, "description": "x", "budgetCategoryId": id }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = a.get(&a.acct("/expenses?category=abc")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _) = a.delete(&a.acct(&format!("/expenses/{exp_id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, all) = a.get(&a.acct("/expenses")).await;
    assert!(all.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn recurring_costs_validate_due_months_and_build_calendar() {
    let app = TestApp::new().await;
    let a = app.register("Sara Costi").await;

    for bad in [
        json!({ "costGroup": "taxes", "label": "x", "amount": 10, "frequency": "quarterly", "dueMonths": [3, 6, 9] }),
        json!({ "costGroup": "home", "label": "x", "amount": 10, "frequency": "monthly", "dueMonths": [1] }),
        json!({ "costGroup": "home", "label": "x", "amount": 10, "frequency": "annual", "dueMonths": [13] }),
        json!({ "costGroup": "casa", "label": "x", "amount": 10, "frequency": "monthly" }),
        json!({ "costGroup": "home", "label": "x", "amount": 10, "frequency": "weekly" }),
    ] {
        let (status, body) = a.post(&a.acct("/recurring-costs"), bad.clone()).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad} → {body}");
    }

    let rent = create(
        &a,
        "/recurring-costs",
        json!({ "costGroup": "home", "label": "Affitto", "amount": 650, "frequency": "monthly" }),
    )
    .await;
    assert_money(&rent["yearlyTotal"], 7800.0);
    let tv = create(
        &a,
        "/recurring-costs",
        json!({ "costGroup": "subscriptions", "label": "TradingView", "amount": 120, "frequency": "annual", "dueMonths": [6], "investmentRelated": true }),
    )
    .await;
    assert_money(&tv["monthlyEquivalent"], 10.0);
    let tax = create(
        &a,
        "/recurring-costs",
        json!({ "costGroup": "taxes", "label": "Bollo", "amount": 100, "frequency": "annual", "dueMonths": [1] }),
    )
    .await;
    let tax_id = tax["id"].as_str().unwrap();

    // Changing the frequency revalidates the schedule.
    let (status, _) =
        a.patch(&a.acct(&format!("/recurring-costs/{tax_id}")), json!({ "frequency": "quarterly" })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let (status, tax) = a
        .patch(
            &a.acct(&format!("/recurring-costs/{tax_id}")),
            json!({ "frequency": "quarterly", "dueMonths": [10, 1, 4, 7] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{tax}");
    assert_eq!(tax["dueMonths"], json!([1, 4, 7, 10]));

    let (status, cal) = a.get(&a.acct("/recurring-costs/calendar?year=2027")).await;
    assert_eq!(status, StatusCode::OK, "{cal}");
    let months = cal["months"].as_array().unwrap();
    assert_eq!(months.len(), 12);
    assert_eq!(months[0]["month"], "2027-01");
    assert_money(&months[0]["total"], 750.0);
    assert_money(&months[1]["total"], 650.0);
    assert_money(&months[5]["total"], 770.0);
    assert_money(&months[5]["investmentTotal"], 120.0);
    assert_eq!(months[5]["items"].as_array().unwrap().len(), 2);
    assert_money(&cal["annualTotal"], 8320.0);
    assert_money(&cal["investmentTotal"], 120.0);
    assert_money(&cal["otherTotal"], 8200.0);

    let (_, list) = a.get(&a.acct("/recurring-costs")).await;
    assert_eq!(list.as_array().unwrap().len(), 3);
    let (status, _) = a.delete(&a.acct(&format!("/recurring-costs/{tax_id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = a.delete(&a.acct(&format!("/recurring-costs/{tax_id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn loans_schedule_and_fixed_costs() {
    let app = TestApp::new().await;
    let a = app.register("Paolo Prestito").await;

    let (status, _) = a
        .post(
            &a.acct("/loans"),
            json!({ "title": "x", "lender": "y", "principal": 1000, "tanPct": 150, "instalments": 12, "firstDueDate": "2025-01-15" }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    let loan = create(
        &a,
        "/loans",
        json!({
            "title": "Finanziamento auto", "lender": "Banca", "principal": 10000, "tanPct": 5,
            "instalments": 12, "firstDueDate": "2025-01-15", "createRecurringCost": true
        }),
    )
    .await;
    assert_money(&loan["instalmentAmount"], 856.07);
    assert_money(&loan["computedInstalment"], 856.07);
    assert!(loan["warning"].is_null());
    assert!(loan["recurringCostId"].is_string());
    let id = loan["id"].as_str().unwrap();

    let (status, schedule) = a.get(&a.acct(&format!("/loans/{id}/schedule"))).await;
    assert_eq!(status, StatusCode::OK, "{schedule}");
    let rows = schedule["instalments"].as_array().unwrap();
    assert_eq!(rows.len(), 12);
    assert_money(&rows[0]["interest"], 41.67);
    assert_money(&rows[0]["principal"], 814.40);
    assert_money(&rows[0]["residual"], 9185.60);
    assert_eq!(rows[11]["dueDate"], "2025-12-15");
    assert_money(&rows[11]["residual"], 0.0);
    assert!(schedule["warning"].is_null());

    // The instalment is a fixed cost while the loan runs, and only then.
    let (_, jun) = a.get(&a.acct("/budget/2025-06")).await;
    assert_money(&jun["fixedCostsTotal"], 856.07);
    let (_, after) = a.get(&a.acct("/budget/2026-01")).await;
    assert_money(&after["fixedCostsTotal"], 0.0);
    let (_, before) = a.get(&a.acct("/budget/2024-12")).await;
    assert_money(&before["fixedCostsTotal"], 0.0);

    // Every instalment is in the past: fully repaid.
    let (status, detail) = a.get(&a.acct(&format!("/loans/{id}"))).await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    assert_eq!(detail["paidInstalments"], 12);
    assert_money(&detail["residual"], 0.0);
    assert!(detail["nextInstalments"].as_array().unwrap().is_empty());

    // A contract instalment far from the computed one raises a warning and moves the linked cost.
    let (status, patched) = a.patch(&a.acct(&format!("/loans/{id}")), json!({ "instalmentAmount": 900 })).await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    assert!(patched["warning"].is_string());
    let (_, schedule) = a.get(&a.acct(&format!("/loans/{id}/schedule"))).await;
    assert!(schedule["warning"].is_string());
    assert_money(&schedule["storedInstalment"], 900.0);
    let (_, costs) = a.get(&a.acct("/recurring-costs")).await;
    assert_eq!(costs[0]["costGroup"], "loans");
    assert_eq!(costs[0]["loanId"], id);
    assert_money(&costs[0]["amount"], 900.0);

    let (_, list) = a.get(&a.acct("/loans")).await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    // Deleting the loan removes its linked cost.
    let (status, _) = a.delete(&a.acct(&format!("/loans/{id}"))).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, costs) = a.get(&a.acct("/recurring-costs")).await;
    assert!(costs.as_array().unwrap().is_empty());
    let (status, _) = a.get(&a.acct(&format!("/loans/{id}"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn strangers_get_404_and_viewers_get_403() {
    let app = TestApp::new().await;
    let a = app.register("Anna Titolare").await;
    let b = app.register("Bruno Estraneo").await;
    let expense = create(&a, "/expenses", json!({ "day": "2025-02-01", "amount": 10, "description": "Caffè" })).await;
    let expense_id = expense["id"].as_str().unwrap();
    let a_budget = format!("/accounts/{}/budget/2025-02", a.account_id);

    // A stranger cannot see the account at all.
    let (status, _) = b.get(&a_budget).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = b.get(&format!("/accounts/{}/expenses", a.account_id)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Nor reach a's expense through their own account.
    let (status, _) = b.patch(&b.acct(&format!("/expenses/{expense_id}")), json!({ "amount": 1 })).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // As a viewer they can read but not edit.
    grant_viewer(&app, &a, &b).await;
    let (status, summary) = b.get(&a_budget).await;
    assert_eq!(status, StatusCode::OK, "{summary}");
    assert_money(&summary["totalSpent"], 10.0);
    let (status, err) = b.put(&a_budget, json!({ "expectedIncome": 1, "variableBudget": 1 })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(err["error"]["message"], "budget.edit");
    let (status, _) = b
        .post(
            &format!("/accounts/{}/expenses", a.account_id),
            json!({ "day": "2025-02-02", "amount": 5, "description": "x" }),
        )
        .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = b.delete(&format!("/accounts/{}/expenses/{expense_id}", a.account_id)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
