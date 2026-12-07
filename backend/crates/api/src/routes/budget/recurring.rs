//! Recurring costs ("Previsti, non da ricordare"): rent, bills, subscriptions, taxes, loan instalments.
//!
//! A cost is due every month (`monthly`, `due_months` empty) or only in its `due_months` (`bimonthly` → 6 months,
//! `quarterly` → 4, `semiannual` → 2, `annual` → 1). A cost linked to a loan is due only while the loan runs.

use std::collections::{BTreeMap, HashMap};

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, patch},
};
use chrono::{Datelike, NaiveDate, Utc};
use entity::{loans, recurring_costs};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{double_option, invalid, non_negative, read_ctx, write_ctx};
use crate::{
    audit,
    auth::AuthUser,
    domain::{loan, valuation::money},
    error::{ApiError, ApiResult},
    state::AppState,
};

pub const GROUPS: &[&str] =
    &["home", "utilities", "subscriptions", "insurance", "loans", "taxes", "investing", "other"];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/recurring-costs", get(list).post(create))
        .route("/accounts/{account_id}/recurring-costs/calendar", get(calendar))
        .route("/accounts/{account_id}/recurring-costs/{id}", patch(update).delete(remove))
}

// ---------- rules ----------

/// How many due months a frequency needs (`monthly` needs none: it is due every month).
pub fn due_month_count(frequency: &str) -> Option<usize> {
    Some(match frequency {
        "monthly" => 0,
        "bimonthly" => 6,
        "quarterly" => 4,
        "semiannual" => 2,
        "annual" => 1,
        _ => return None,
    })
}

/// Check `due_months` against the frequency; returns them sorted.
pub fn check_schedule(frequency: &str, due_months: &[i32]) -> ApiResult<Vec<i32>> {
    let expected = due_month_count(frequency).ok_or_else(|| {
        invalid(
            "frequency",
            "one_of",
            "La frequenza deve essere mensile, bimestrale, trimestrale, semestrale o annuale",
        )
    })?;
    let mut months = due_months.to_vec();
    months.sort_unstable();
    months.dedup();
    if months.len() != due_months.len() || months.iter().any(|m| !(1..=12).contains(m)) {
        return Err(invalid("dueMonths", "range", "I mesi devono essere numeri diversi da 1 a 12"));
    }
    if months.len() != expected {
        let message = match expected {
            0 => "Un costo mensile non ha mesi di scadenza".to_owned(),
            1 => format!("Un costo {} ha esattamente 1 mese di scadenza", frequency_label(frequency)),
            n => format!("Un costo {} ha esattamente {n} mesi di scadenza", frequency_label(frequency)),
        };
        return Err(invalid("dueMonths", "frequency", message));
    }
    Ok(months)
}

/// Italian adjective of a frequency ("un costo trimestrale").
fn frequency_label(frequency: &str) -> &str {
    match frequency {
        "monthly" => "mensile",
        "bimonthly" => "bimestrale",
        "quarterly" => "trimestrale",
        "semiannual" => "semestrale",
        "annual" => "annuale",
        other => other,
    }
}

/// Whether an active cost falls due in `month`; a loan instalment only while the loan runs.
pub fn is_due(cost: &recurring_costs::Model, linked_loan: Option<&loans::Model>, month: NaiveDate) -> bool {
    if !cost.active {
        return false;
    }
    if linked_loan.is_some_and(|l| !loan::runs_in(l.first_due_date, l.instalments.max(0) as u32, month)) {
        return false;
    }
    cost.frequency == "monthly" || cost.due_months.contains(&(month.month() as i32))
}

/// Payments per calendar year (ignoring loan start and end).
pub fn per_year(cost: &recurring_costs::Model) -> usize {
    if cost.frequency == "monthly" { 12 } else { cost.due_months.len() }
}

/// What a cost weighs on an average month: `amount × payments per year / 12`. The single definition behind
/// `RecurringCost.monthlyEquivalent` and `BudgetSummary.fixedCostsMonthlyAverage`.
pub fn monthly_equivalent(cost: &recurring_costs::Model) -> Decimal {
    money(cost.amount * Decimal::from(per_year(cost)) / Decimal::from(12))
}

/// The account's recurring costs (all, or only active ones) and the loans they are linked to.
pub async fn load(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    only_active: bool,
) -> ApiResult<(Vec<recurring_costs::Model>, HashMap<Uuid, loans::Model>)> {
    let mut query = recurring_costs::Entity::find().filter(recurring_costs::Column::AccountId.eq(account_id));
    if only_active {
        query = query.filter(recurring_costs::Column::Active.eq(true));
    }
    let costs = query
        .order_by_asc(recurring_costs::Column::CostGroup)
        .order_by_asc(recurring_costs::Column::Label)
        .all(db)
        .await?;
    let loans = loans::Entity::find()
        .filter(loans::Column::AccountId.eq(account_id))
        .all(db)
        .await?
        .into_iter()
        .map(|l| (l.id, l))
        .collect();
    Ok((costs, loans))
}

// ---------- DTOs ----------

/// A cost that comes back on a schedule (rent, bills, subscriptions, taxes, loan instalments).
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RecurringCost)]
pub struct RecurringCostDto {
    pub id: Uuid,
    /// `home`, `utilities`, `subscriptions`, `insurance`, `loans`, `taxes`, `investing`, `other`.
    #[schema(example = "utilities")]
    pub cost_group: String,
    #[schema(example = "Bolletta luce")]
    pub label: String,
    /// EUR per payment.
    pub amount: Decimal,
    /// `monthly`, `bimonthly`, `quarterly`, `semiannual`, `annual`.
    #[schema(example = "bimonthly")]
    pub frequency: String,
    /// Months (1–12) the cost falls due; empty for `monthly`.
    #[schema(example = json!([2, 4, 6, 8, 10, 12]))]
    pub due_months: Vec<i32>,
    pub due_day: Option<i32>,
    pub is_estimate: bool,
    pub loan_id: Option<Uuid>,
    pub investment_related: bool,
    pub active: bool,
    /// `amount × payments per year / 12`.
    pub monthly_equivalent: Decimal,
    /// `amount × payments per year`.
    pub yearly_total: Decimal,
}

impl From<recurring_costs::Model> for RecurringCostDto {
    fn from(m: recurring_costs::Model) -> Self {
        let n = Decimal::from(per_year(&m));
        Self {
            monthly_equivalent: monthly_equivalent(&m),
            yearly_total: money(m.amount * n),
            id: m.id,
            cost_group: m.cost_group,
            label: m.label,
            amount: money(m.amount),
            frequency: m.frequency,
            due_months: m.due_months,
            due_day: m.due_day,
            is_estimate: m.is_estimate,
            loan_id: m.loan_id,
            investment_related: m.investment_related,
            active: m.active,
        }
    }
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = CreateRecurringCost)]
pub struct CreateCost {
    /// `home`, `utilities`, `subscriptions`, `insurance`, `loans`, `taxes`, `investing`, `other`.
    #[schema(example = "utilities")]
    pub cost_group: String,
    #[validate(length(min = 1, max = 120))]
    #[schema(min_length = 1, max_length = 120, example = "Bolletta luce")]
    pub label: String,
    /// EUR per payment, ≥ 0.
    #[schema(example = 80)]
    pub amount: Decimal,
    /// `monthly`, `bimonthly`, `quarterly`, `semiannual`, `annual`.
    #[schema(example = "bimonthly")]
    pub frequency: String,
    /// Distinct months 1–12, as many as the frequency needs (6, 4, 2, 1; none for `monthly`).
    #[serde(default)]
    #[schema(example = json!([2, 4, 6, 8, 10, 12]))]
    pub due_months: Vec<i32>,
    #[validate(range(min = 1, max = 31))]
    #[schema(minimum = 1, maximum = 31)]
    pub due_day: Option<i32>,
    #[serde(default)]
    pub is_estimate: bool,
    /// A loan of the account; the cost must then be `monthly`.
    pub loan_id: Option<Uuid>,
    #[serde(default)]
    pub investment_related: bool,
    /// Defaults to `true`.
    pub active: Option<bool>,
}

/// Cost changes; absent fields are kept, `null` clears `dueDay` and `loanId`. The resulting schedule is checked.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateRecurringCost)]
pub struct UpdateCost {
    pub cost_group: Option<String>,
    #[validate(length(min = 1, max = 120))]
    #[schema(min_length = 1, max_length = 120)]
    pub label: Option<String>,
    pub amount: Option<Decimal>,
    /// Switching to `monthly` without `dueMonths` clears them.
    pub frequency: Option<String>,
    pub due_months: Option<Vec<i32>>,
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<i32>, minimum = 1, maximum = 31)]
    pub due_day: Option<Option<i32>>,
    pub is_estimate: Option<bool>,
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<Uuid>)]
    pub loan_id: Option<Option<Uuid>>,
    pub investment_related: Option<bool>,
    pub active: Option<bool>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CalendarQuery {
    /// 1900–2200; defaults to the current year.
    #[param(example = 2026)]
    pub year: Option<i32>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RecurringCalendarItem)]
pub struct CalendarItem {
    pub id: Uuid,
    pub label: String,
    pub cost_group: String,
    pub amount: Decimal,
    pub due_day: Option<i32>,
    pub is_estimate: bool,
    pub investment_related: bool,
    pub loan_id: Option<Uuid>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RecurringCalendarMonth)]
pub struct CalendarMonth {
    /// `YYYY-MM`.
    #[schema(example = "2026-12")]
    pub month: String,
    pub items: Vec<CalendarItem>,
    pub total: Decimal,
    pub investment_total: Decimal,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RecurringGroupTotal)]
pub struct GroupTotal {
    pub cost_group: String,
    pub total: Decimal,
}

/// The year's recurring costs month by month, with totals per group.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RecurringCalendar)]
pub struct CalendarResponse {
    pub year: i32,
    pub months: Vec<CalendarMonth>,
    pub annual_total: Decimal,
    /// Costs marked as investment-related (also shown among investment costs).
    pub investment_total: Decimal,
    pub other_total: Decimal,
    /// Average per month over the year.
    pub monthly_average: Decimal,
    pub by_group: Vec<GroupTotal>,
}

// ---------- handlers ----------

fn check_group(group: &str) -> ApiResult<()> {
    if GROUPS.contains(&group) {
        Ok(())
    } else {
        Err(invalid("costGroup", "one_of", format!("Gruppo non valido: usa uno tra {}", GROUPS.join(", "))))
    }
}

/// A loan linked to a cost must belong to the same account, and its instalment is monthly.
async fn check_loan(db: &impl ConnectionTrait, account_id: Uuid, loan_id: Uuid, frequency: &str) -> ApiResult<()> {
    loans::Entity::find_by_id(loan_id)
        .filter(loans::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("loan"))?;
    if frequency != "monthly" {
        return Err(invalid("frequency", "loan", "La rata di un finanziamento è mensile"));
    }
    Ok(())
}

async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<recurring_costs::Model> {
    recurring_costs::Entity::find_by_id(id)
        .filter(recurring_costs::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("recurring cost"))
}

/// The account's recurring costs, inactive ones included.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/recurring-costs",
    operation_id = "listRecurringCosts",
    tag = "budget",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Costi ricorrenti", body = Vec<RecurringCostDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<RecurringCostDto>>> {
    let ctx = read_ctx(&state, &user, account_id).await?;
    let (costs, _) = load(&state.db, ctx.account_id(), false).await?;
    Ok(Json(costs.into_iter().map(Into::into).collect()))
}

/// Add a recurring cost.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/recurring-costs",
    operation_id = "createRecurringCost",
    tag = "budget",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateCost,
    responses(
        (status = 201, description = "Costo ricorrente creato", body = RecurringCostDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o finanziamento non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Gruppo, frequenza o mesi di scadenza non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateCost>,
) -> ApiResult<(StatusCode, Json<RecurringCostDto>)> {
    req.validate()?;
    check_group(&req.cost_group)?;
    non_negative("amount", req.amount)?;
    let due_months = check_schedule(&req.frequency, &req.due_months)?;
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    if let Some(loan_id) = req.loan_id {
        check_loan(&txn, ctx.account_id(), loan_id, &req.frequency).await?;
    }
    let row = recurring_costs::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(ctx.account_id()),
        cost_group: Set(req.cost_group),
        label: Set(req.label.trim().to_owned()),
        amount: Set(req.amount),
        frequency: Set(req.frequency),
        due_months: Set(due_months),
        due_day: Set(req.due_day),
        is_estimate: Set(req.is_estimate),
        loan_id: Set(req.loan_id),
        investment_related: Set(req.investment_related),
        active: Set(req.active.unwrap_or(true)),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    let dto = RecurringCostDto::from(row);
    audit::Event::on(&ctx, "recurring_cost.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Edit a recurring cost.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/recurring-costs/{id}",
    operation_id = "updateRecurringCost",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Costo ricorrente"),
    ),
    request_body = UpdateCost,
    responses(
        (status = 200, description = "Costo ricorrente aggiornato", body = RecurringCostDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto, costo o finanziamento non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Gruppo, frequenza o mesi di scadenza non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateCost>,
) -> ApiResult<Json<RecurringCostDto>> {
    req.validate()?;
    if let Some(group) = &req.cost_group {
        check_group(group)?;
    }
    if let Some(amount) = req.amount {
        non_negative("amount", amount)?;
    }
    if req.due_day.flatten().is_some_and(|day| !(1..=31).contains(&day)) {
        return Err(invalid("dueDay", "range", "Il giorno va da 1 a 31"));
    }
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let current = find(&txn, ctx.account_id(), id).await?;
    let before = RecurringCostDto::from(current.clone());

    // Validate the resulting schedule, not just the fields that changed.
    let frequency = req.frequency.clone().unwrap_or_else(|| current.frequency.clone());
    let due_months = match (&req.due_months, &req.frequency) {
        (Some(m), _) => m.clone(),
        // Switching to monthly without new months clears them.
        (None, Some(f)) if f == "monthly" => Vec::new(),
        (None, _) => current.due_months.clone(),
    };
    let due_months = check_schedule(&frequency, &due_months)?;
    let loan_id = req.loan_id.unwrap_or(current.loan_id);
    if let Some(loan_id) = loan_id {
        check_loan(&txn, ctx.account_id(), loan_id, &frequency).await?;
    }

    let mut active = current.into_active_model();
    if let Some(group) = req.cost_group {
        active.cost_group = Set(group);
    }
    if let Some(label) = req.label {
        active.label = Set(label.trim().to_owned());
    }
    if let Some(amount) = req.amount {
        active.amount = Set(amount);
    }
    active.frequency = Set(frequency);
    active.due_months = Set(due_months);
    if let Some(day) = req.due_day {
        active.due_day = Set(day);
    }
    if let Some(v) = req.is_estimate {
        active.is_estimate = Set(v);
    }
    active.loan_id = Set(loan_id);
    if let Some(v) = req.investment_related {
        active.investment_related = Set(v);
    }
    if let Some(v) = req.active {
        active.active = Set(v);
    }
    let dto = RecurringCostDto::from(active.update(&txn).await?);
    audit::Event::on(&ctx, "recurring_cost.updated", Some(id)).before(&before).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete a recurring cost.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/recurring-costs/{id}",
    operation_id = "deleteRecurringCost",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Costo ricorrente"),
    ),
    responses(
        (status = 204, description = "Costo ricorrente eliminato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o costo non trovati", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let current = find(&txn, ctx.account_id(), id).await?;
    let before = RecurringCostDto::from(current.clone());
    recurring_costs::Entity::delete_by_id(current.id).exec(&txn).await?;
    audit::Event::on(&ctx, "recurring_cost.deleted", Some(id)).before(&before).record(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Month by month: which active costs fall due in `year`, with totals and the investment-related split.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/recurring-costs/calendar",
    operation_id = "getRecurringCostCalendar",
    tag = "budget",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), CalendarQuery),
    responses(
        (status = 200, description = "Scadenze dell'anno, mese per mese", body = CalendarResponse),
        (status = 400, description = "Anno non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn calendar(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<CalendarQuery>,
) -> ApiResult<Json<CalendarResponse>> {
    let year = q.year.unwrap_or_else(|| Utc::now().year());
    if !(1900..=2200).contains(&year) {
        return Err(ApiError::BadRequest(format!("Anno non valido: {year}")));
    }
    let ctx = read_ctx(&state, &user, account_id).await?;
    let (costs, loans) = load(&state.db, ctx.account_id(), true).await?;

    let mut months = Vec::with_capacity(12);
    let mut by_group: BTreeMap<String, Decimal> = BTreeMap::new();
    let (mut annual_total, mut investment_total) = (Decimal::ZERO, Decimal::ZERO);
    for m in 1..=12 {
        let month = NaiveDate::from_ymd_opt(year, m, 1).ok_or_else(|| anyhow::anyhow!("invalid month {year}-{m}"))?;
        let mut items: Vec<CalendarItem> = costs
            .iter()
            .filter(|c| is_due(c, c.loan_id.and_then(|id| loans.get(&id)), month))
            .map(|c| CalendarItem {
                id: c.id,
                label: c.label.clone(),
                cost_group: c.cost_group.clone(),
                amount: money(c.amount),
                due_day: c.due_day,
                is_estimate: c.is_estimate,
                investment_related: c.investment_related,
                loan_id: c.loan_id,
            })
            .collect();
        items.sort_by_key(|i| (i.due_day.unwrap_or(32), i.label.clone()));
        let total: Decimal = items.iter().map(|i| i.amount).sum();
        let investment: Decimal = items.iter().filter(|i| i.investment_related).map(|i| i.amount).sum();
        for i in &items {
            *by_group.entry(i.cost_group.clone()).or_default() += i.amount;
        }
        annual_total += total;
        investment_total += investment;
        months.push(CalendarMonth {
            month: month.format("%Y-%m").to_string(),
            items,
            total,
            investment_total: investment,
        });
    }
    Ok(Json(CalendarResponse {
        year,
        months,
        annual_total,
        investment_total,
        other_total: annual_total - investment_total,
        monthly_average: money(annual_total / Decimal::from(12)),
        by_group: by_group.into_iter().map(|(cost_group, total)| GroupTotal { cost_group, total }).collect(),
    }))
}

#[cfg(test)]
mod tests {
    use rust_decimal::dec;

    use super::*;

    fn cost(frequency: &str, due_months: Vec<i32>) -> recurring_costs::Model {
        recurring_costs::Model {
            id: Uuid::nil(),
            account_id: Uuid::nil(),
            cost_group: "home".into(),
            label: "x".into(),
            amount: dec!(100),
            frequency: frequency.into(),
            due_months,
            due_day: None,
            is_estimate: false,
            loan_id: None,
            investment_related: false,
            active: true,
            created_at: Utc::now().into(),
        }
    }

    fn m(month: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, month, 1).unwrap()
    }

    #[test]
    fn schedule_matches_frequency() {
        assert_eq!(check_schedule("monthly", &[]).unwrap(), Vec::<i32>::new());
        assert!(check_schedule("monthly", &[1]).is_err());
        assert_eq!(check_schedule("quarterly", &[12, 3, 6, 9]).unwrap(), vec![3, 6, 9, 12]);
        assert!(check_schedule("quarterly", &[3, 6, 9]).is_err());
        assert!(check_schedule("annual", &[13]).is_err());
        assert!(check_schedule("semiannual", &[6, 6]).is_err());
        assert!(check_schedule("weekly", &[]).is_err());
        assert_eq!(check_schedule("bimonthly", &[1, 3, 5, 7, 9, 11]).unwrap().len(), 6);
    }

    #[test]
    fn due_months() {
        let monthly = cost("monthly", vec![]);
        assert!(is_due(&monthly, None, m(2)));
        let annual = cost("annual", vec![3]);
        assert!(is_due(&annual, None, m(3)));
        assert!(!is_due(&annual, None, m(4)));
        let mut inactive = cost("monthly", vec![]);
        inactive.active = false;
        assert!(!is_due(&inactive, None, m(1)));
        assert_eq!(per_year(&cost("quarterly", vec![3, 6, 9, 12])), 4);
    }
}
