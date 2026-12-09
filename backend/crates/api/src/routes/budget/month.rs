//! The monthly budget (5.1): income and variable budget per month, fixed costs due, spending against caps and
//! what is left for the plan (D5: `income − fixed costs − variable budget = available for the plan`).

use std::collections::HashMap;

use crate::extract::Path;
use axum::{Json, Router, extract::State, routing::get};
use chrono::{Datelike, NaiveDate, Utc};
use entity::{budget_months, plan_versions};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{categories, expenses, non_negative, read_ctx, recurring, write_ctx};
use crate::{
    audit,
    auth::AuthUser,
    domain::{
        month,
        valuation::{money, pct, share_pct},
    },
    error::ApiResult,
    state::AppState,
};

/// A category at or above this share of its cap is flagged as `warning`.
const WARNING_RATIO: Decimal = rust_decimal::dec!(0.75);

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/budget/{month}", get(get_month).put(put_month))
        .route("/accounts/{account_id}/budget/{month}/days", get(days))
}

// ---------- DTOs ----------

/// Where the month's income and variable budget come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
#[schema(as = BudgetSettingsSource)]
pub enum SettingsSource {
    /// Set for this very month.
    Month,
    /// Carried over from the latest earlier month that was set.
    Inherited,
    /// Nothing set yet: zeros.
    Default,
}

/// A recurring cost due in the month.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = BudgetFixedCost)]
pub struct FixedCostItem {
    pub id: Uuid,
    pub label: String,
    pub cost_group: String,
    pub amount: Decimal,
    pub frequency: String,
    pub due_day: Option<i32>,
    pub is_estimate: bool,
    pub loan_id: Option<Uuid>,
}

/// A budget category's spending in the month against its cap.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = BudgetCategoryUsage)]
pub struct CategoryUsage {
    pub id: Uuid,
    pub label: String,
    pub icon: String,
    pub cap: Decimal,
    pub spent: Decimal,
    /// `cap − spent`, negative when over the cap.
    pub remaining: Decimal,
    pub used_pct: Decimal,
    /// `ok`, `warning` (≥ 75% of the cap) or `over`.
    #[schema(value_type = String, example = "ok")]
    pub status: &'static str,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = BudgetActivePlan)]
pub struct ActivePlan {
    pub id: Uuid,
    pub number: i32,
    pub name: String,
    pub monthly_amount: Decimal,
}

/// The month's budget (5.1): income, fixed costs, variable budget, spending and what is left for the plan (D5).
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BudgetSummary {
    /// `YYYY-MM`.
    pub month: String,
    pub settings_source: SettingsSource,
    /// The month the income and variable budget come from, when inherited.
    pub settings_from: Option<String>,
    pub expected_income: Decimal,
    pub variable_budget: Decimal,
    /// Fixed costs due in this month (the `fixedCosts` rows): what D5 subtracts. Varies month to month with
    /// bimonthly, quarterly and annual costs.
    pub fixed_costs_total: Decimal,
    /// Σ `monthlyEquivalent` of the active recurring costs: what the fixed costs weigh on an average month, the
    /// total of "Costi ricorrenti". Differs from `fixedCostsTotal` whenever a non-monthly cost is (not) due.
    pub fixed_costs_monthly_average: Decimal,
    pub fixed_costs: Vec<FixedCostItem>,
    pub fixed_costs_pct_of_income: Decimal,
    pub categories: Vec<CategoryUsage>,
    pub categories_cap_total: Decimal,
    /// `variable budget − Σ caps`: budget not assigned to any category (negative when caps exceed it).
    pub unallocated_budget: Decimal,
    pub uncategorized_spent: Decimal,
    pub total_spent: Decimal,
    /// `max(0, variable budget − spent)`.
    pub remaining_budget: Decimal,
    pub spent_pct: Decimal,
    pub over_budget: bool,
    /// D5: `income − fixed costs − variable budget` (negative when the month does not add up).
    pub available_for_plan: Decimal,
    pub active_plan: Option<ActivePlan>,
    /// The active plan's monthly amount (0 without an active plan).
    pub plan_monthly_amount: Decimal,
    /// `available for the plan − plan monthly amount`: negative when the plan asks more than is available.
    pub plan_gap: Decimal,
    pub plan_exceeds_available: bool,
    pub days_in_month: u32,
    pub days_passed: u32,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PutBudgetMonth)]
pub struct PutMonth {
    /// EUR, ≥ 0.
    #[schema(example = 3200)]
    pub expected_income: Decimal,
    /// Cap on everyday spending, EUR, ≥ 0.
    #[schema(example = 900)]
    pub variable_budget: Decimal,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = BudgetDay)]
pub struct DayPoint {
    pub date: NaiveDate,
    pub spent: Decimal,
    /// Spent from day 1 to this day.
    pub cumulative: Decimal,
    /// Linear pace: `variable budget × day / days in month`.
    pub pace: Decimal,
    /// The day has not come yet.
    pub future: bool,
}

/// Daily spending of a month for the chart.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = BudgetDays)]
pub struct DaysResponse {
    pub month: String,
    pub variable_budget: Decimal,
    pub days_in_month: u32,
    pub days_passed: u32,
    pub total_spent: Decimal,
    /// End-of-month spending at the current daily rate (`None` before the month starts).
    pub projected_spent: Option<Decimal>,
    pub days: Vec<DayPoint>,
}

// ---------- computation ----------

/// What an average month costs: Σ monthly equivalent of the active recurring costs + the variable budget of the
/// current month (inherited when not set). The one definition of "spese mensili" behind the emergency fund, in
/// Rischio (2.4) and in the emergency-fund goal (6.x). Zero when the budget is not set up.
pub async fn monthly_expenses(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Decimal> {
    let s = settings(db, account_id, month::current()).await?;
    let (costs, _) = recurring::load(db, account_id, true).await?;
    let fixed: Decimal = costs.iter().map(recurring::monthly_equivalent).sum();
    Ok(money(fixed + s.budget))
}

struct Settings {
    income: Decimal,
    budget: Decimal,
    source: SettingsSource,
    from: Option<NaiveDate>,
}

/// The month's income and variable budget, else the latest earlier month's, else zeros.
async fn settings(db: &impl ConnectionTrait, account_id: Uuid, m: NaiveDate) -> ApiResult<Settings> {
    let row = budget_months::Entity::find()
        .filter(budget_months::Column::AccountId.eq(account_id))
        .filter(budget_months::Column::Month.lte(m))
        .order_by_desc(budget_months::Column::Month)
        .one(db)
        .await?;
    Ok(match row {
        Some(r) if r.month == m => {
            Settings { income: r.expected_income, budget: r.variable_budget, source: SettingsSource::Month, from: None }
        }
        Some(r) => Settings {
            income: r.expected_income,
            budget: r.variable_budget,
            source: SettingsSource::Inherited,
            from: Some(r.month),
        },
        None => Settings { income: Decimal::ZERO, budget: Decimal::ZERO, source: SettingsSource::Default, from: None },
    })
}

fn days_in(m: NaiveDate) -> u32 {
    (month::add(m, 1) - m).num_days() as u32
}

/// Days of `m` already elapsed (today included).
fn days_passed(m: NaiveDate, today: NaiveDate) -> u32 {
    let current = month::start_of(today);
    if m < current {
        days_in(m)
    } else if m == current {
        today.day()
    } else {
        0
    }
}

fn label(m: NaiveDate) -> String {
    m.format("%Y-%m").to_string()
}

fn status(spent: Decimal, cap: Decimal) -> &'static str {
    if cap.is_zero() {
        return if spent > Decimal::ZERO { "over" } else { "ok" };
    }
    let ratio = spent / cap;
    if ratio > Decimal::ONE {
        "over"
    } else if ratio >= WARNING_RATIO {
        "warning"
    } else {
        "ok"
    }
}

pub async fn summary(db: &impl ConnectionTrait, account_id: Uuid, m: NaiveDate) -> ApiResult<BudgetSummary> {
    let s = settings(db, account_id, m).await?;
    let income = money(s.income);
    let budget = money(s.budget);

    // Fixed costs due this month.
    let (costs, loans) = recurring::load(db, account_id, true).await?;
    let fixed_costs: Vec<FixedCostItem> = costs
        .iter()
        .filter(|c| recurring::is_due(c, c.loan_id.and_then(|id| loans.get(&id)), m))
        .map(|c| FixedCostItem {
            id: c.id,
            label: c.label.clone(),
            cost_group: c.cost_group.clone(),
            amount: money(c.amount),
            frequency: c.frequency.clone(),
            due_day: c.due_day,
            is_estimate: c.is_estimate,
            loan_id: c.loan_id,
        })
        .collect();
    let fixed_total: Decimal = fixed_costs.iter().map(|c| c.amount).sum();
    let fixed_average: Decimal = costs.iter().map(recurring::monthly_equivalent).sum();

    // Spending per category.
    let spent_rows = expenses::in_range(db, account_id, m, month::add(m, 1)).await?;
    let mut spent_by: HashMap<Option<Uuid>, Decimal> = HashMap::new();
    for e in &spent_rows {
        *spent_by.entry(e.budget_category_id).or_default() += e.amount;
    }
    let cats = categories::load(db, account_id).await?;
    let categories: Vec<CategoryUsage> = cats
        .into_iter()
        .map(|c| {
            let cap = money(c.monthly_cap);
            let spent = money(spent_by.get(&Some(c.id)).copied().unwrap_or_default());
            CategoryUsage {
                status: status(spent, cap),
                used_pct: pct(share_pct(spent, cap)),
                remaining: cap - spent,
                id: c.id,
                label: c.label,
                icon: c.icon,
                cap,
                spent,
            }
        })
        .collect();
    let cap_total: Decimal = categories.iter().map(|c| c.cap).sum();
    let total_spent = money(spent_rows.iter().map(|e| e.amount).sum());
    let uncategorized = money(spent_by.get(&None).copied().unwrap_or_default());

    // D5 and the active plan.
    let available = income - fixed_total - budget;
    let plan = plan_versions::Entity::find()
        .filter(plan_versions::Column::AccountId.eq(account_id))
        .filter(plan_versions::Column::Status.eq("active"))
        .one(db)
        .await?
        .map(|p| ActivePlan { id: p.id, number: p.number, name: p.name, monthly_amount: money(p.monthly_amount) });
    let plan_amount = plan.as_ref().map(|p| p.monthly_amount).unwrap_or_default();

    let today = Utc::now().date_naive();
    Ok(BudgetSummary {
        month: label(m),
        settings_source: s.source,
        settings_from: s.from.map(label),
        expected_income: income,
        variable_budget: budget,
        fixed_costs_total: fixed_total,
        fixed_costs_monthly_average: fixed_average,
        fixed_costs,
        fixed_costs_pct_of_income: pct(share_pct(fixed_total, income)),
        categories,
        categories_cap_total: cap_total,
        unallocated_budget: budget - cap_total,
        uncategorized_spent: uncategorized,
        total_spent,
        remaining_budget: (budget - total_spent).max(Decimal::ZERO),
        spent_pct: pct(share_pct(total_spent, budget)),
        over_budget: total_spent > budget,
        available_for_plan: available,
        active_plan: plan,
        plan_monthly_amount: plan_amount,
        plan_gap: available - plan_amount,
        plan_exceeds_available: plan_amount > available,
        days_in_month: days_in(m),
        days_passed: days_passed(m, today),
    })
}

// ---------- handlers ----------

/// The month's budget; income and variable budget are inherited from the latest earlier month that set them.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/budget/{month}",
    operation_id = "getBudgetMonth",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("month" = String, Path, description = "Mese `YYYY-MM`", example = "2026-12"),
    ),
    responses(
        (status = 200, description = "Budget del mese", body = BudgetSummary),
        (status = 400, description = "Mese non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn get_month(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, m)): Path<(Uuid, String)>,
) -> ApiResult<Json<BudgetSummary>> {
    let m = month::parse(&m)?;
    let ctx = read_ctx(&state, &user, account_id).await?;
    Ok(Json(summary(&state.db, ctx.account_id(), m).await?))
}

/// Set the month's expected income and variable budget (later months without their own values inherit them).
#[utoipa::path(
    put,
    path = "/accounts/{account_id}/budget/{month}",
    operation_id = "putBudgetMonth",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("month" = String, Path, description = "Mese `YYYY-MM`", example = "2026-12"),
    ),
    request_body = PutMonth,
    responses(
        (status = 200, description = "Budget del mese aggiornato", body = BudgetSummary),
        (status = 400, description = "Mese non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Importi negativi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn put_month(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, m)): Path<(Uuid, String)>,
    Json(req): Json<PutMonth>,
) -> ApiResult<Json<BudgetSummary>> {
    let m = month::parse(&m)?;
    non_negative("expectedIncome", req.expected_income)?;
    non_negative("variableBudget", req.variable_budget)?;
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let existing = budget_months::Entity::find_by_id((ctx.account_id(), m)).one(&txn).await?;
    let before = existing.as_ref().map(|r| PutMonthAudit::from(r.clone()));
    let saved = match existing {
        Some(row) => {
            let mut active = row.into_active_model();
            active.expected_income = Set(req.expected_income);
            active.variable_budget = Set(req.variable_budget);
            active.update(&txn).await?
        }
        None => {
            budget_months::ActiveModel {
                account_id: Set(ctx.account_id()),
                month: Set(m),
                expected_income: Set(req.expected_income),
                variable_budget: Set(req.variable_budget),
            }
            .insert(&txn)
            .await?
        }
    };
    audit::Event::on(&ctx, "budget.month_updated", None)
        .before(before)
        .after(PutMonthAudit::from(saved))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(summary(&state.db, ctx.account_id(), m).await?))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PutMonthAudit {
    month: String,
    expected_income: Decimal,
    variable_budget: Decimal,
}

impl From<budget_months::Model> for PutMonthAudit {
    fn from(r: budget_months::Model) -> Self {
        Self {
            month: label(r.month),
            expected_income: money(r.expected_income),
            variable_budget: money(r.variable_budget),
        }
    }
}

/// Daily spending for the chart: per day, cumulative, and the linear budget pace to compare against.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/budget/{month}/days",
    operation_id = "getBudgetDays",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("month" = String, Path, description = "Mese `YYYY-MM`", example = "2026-12"),
    ),
    responses(
        (status = 200, description = "Spesa giorno per giorno", body = DaysResponse),
        (status = 400, description = "Mese non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn days(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, m)): Path<(Uuid, String)>,
) -> ApiResult<Json<DaysResponse>> {
    let m = month::parse(&m)?;
    let ctx = read_ctx(&state, &user, account_id).await?;
    let s = settings(&state.db, ctx.account_id(), m).await?;
    let budget = money(s.budget);
    let rows = expenses::in_range(&state.db, ctx.account_id(), m, month::add(m, 1)).await?;
    let n = days_in(m);
    let passed = days_passed(m, Utc::now().date_naive());

    let mut per_day = vec![Decimal::ZERO; n as usize];
    for e in &rows {
        if let Some(slot) = per_day.get_mut(e.day.day0() as usize) {
            *slot += e.amount;
        }
    }
    let mut cumulative = Decimal::ZERO;
    let days: Vec<DayPoint> = per_day
        .into_iter()
        .enumerate()
        .map(|(i, spent)| {
            let d = i as u32 + 1;
            cumulative += spent;
            DayPoint {
                date: m.with_day(d).unwrap_or(m),
                spent: money(spent),
                cumulative: money(cumulative),
                pace: money(budget * Decimal::from(d) / Decimal::from(n)),
                future: d > passed,
            }
        })
        .collect();
    let total = money(cumulative);
    let projected = (passed > 0).then(|| money(total / Decimal::from(passed) * Decimal::from(n)));
    Ok(Json(DaysResponse {
        month: label(m),
        variable_budget: budget,
        days_in_month: n,
        days_passed: passed,
        total_spent: total,
        projected_spent: projected,
        days,
    }))
}

#[cfg(test)]
mod tests {
    use rust_decimal::dec;

    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn category_status() {
        assert_eq!(status(dec!(312), dec!(400)), "warning");
        assert_eq!(status(dec!(210), dec!(140)), "over");
        assert_eq!(status(dec!(96), dec!(250)), "ok");
        assert_eq!(status(dec!(0), dec!(0)), "ok");
        assert_eq!(status(dec!(5), dec!(0)), "over");
    }

    #[test]
    fn month_days() {
        assert_eq!(days_in(d(2026, 2, 1)), 28);
        assert_eq!(days_in(d(2026, 12, 1)), 31);
        assert_eq!(days_passed(d(2026, 12, 1), d(2026, 12, 26)), 26);
        assert_eq!(days_passed(d(2026, 11, 1), d(2026, 12, 26)), 30);
        assert_eq!(days_passed(d(2027, 1, 1), d(2026, 12, 26)), 0);
    }
}
