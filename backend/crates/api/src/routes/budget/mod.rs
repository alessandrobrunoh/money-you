//! Monthly budget, expenses, recurring costs and loans (`/accounts/{id}/{budget,expenses,recurring-costs,loans}/**`).
//!
//! Decision D5: `expected income − fixed costs − variable budget = available for the plan`. Fixed costs are the
//! active recurring costs due in the month; the variable budget is the cap on everyday spending, tracked against
//! the recorded expenses per budget category. Nothing here moves money (D2): expenses and loans are records.

use std::borrow::Cow;

use axum::Router;
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer};
use utoipa::OpenApi;
use uuid::Uuid;
use validator::{ValidationError, ValidationErrors};

use crate::{
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    error::{ApiError, ApiResult},
    state::AppState,
};

mod categories;
mod expenses;
mod loans;
mod month;
pub use month::{monthly_expenses, summary as month_summary};
mod recurring;

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(month::router())
        .merge(categories::router())
        .merge(expenses::router())
        .merge(recurring::router())
        .merge(loans::router())
}

/// Every budget read shows amounts: `account.view` + `balance.view`.
async fn read_ctx(state: &AppState, user: &AuthUser, account_id: Uuid) -> ApiResult<AccountCtx> {
    let ctx = authz::account(&state.db, user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    ctx.require(Permission::BalanceView)?;
    Ok(ctx)
}

/// Every budget write: `budget.edit` on a writable account.
async fn write_ctx(state: &AppState, user: &AuthUser, account_id: Uuid) -> ApiResult<AccountCtx> {
    let ctx = authz::account(&state.db, user, account_id).await?;
    ctx.require(Permission::BudgetEdit)?;
    ctx.require_writable()?;
    Ok(ctx)
}

/// A 422 with one field error, shaped like the `validator` ones.
fn invalid(field: &'static str, code: &'static str, message: impl Into<Cow<'static, str>>) -> ApiError {
    let mut errors = ValidationErrors::new();
    errors.add(field, ValidationError::new(code).with_message(message.into()));
    errors.into()
}

/// Amounts must be zero or positive.
fn non_negative(field: &'static str, v: Decimal) -> ApiResult<()> {
    if v.is_sign_negative() && !v.is_zero() {
        Err(invalid(field, "range", "L'importo non può essere negativo"))
    } else {
        Ok(())
    }
}

/// Amounts that must be strictly positive.
fn positive(field: &'static str, v: Decimal) -> ApiResult<()> {
    if v > Decimal::ZERO { Ok(()) } else { Err(invalid(field, "range", "L'importo deve essere positivo")) }
}

/// For PATCH bodies: distinguishes a missing field (`None`) from an explicit `null` (`Some(None)`).
fn double_option<'de, T, D>(de: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(de).map(Some)
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(
            month::get_month,
            month::put_month,
            month::days,
            categories::list,
            categories::create,
            categories::update,
            categories::remove,
            expenses::list,
            expenses::create,
            expenses::update,
            expenses::remove,
            recurring::list,
            recurring::create,
            recurring::calendar,
            recurring::update,
            recurring::remove,
            loans::list,
            loans::create,
            loans::detail,
            loans::schedule,
            loans::update,
            loans::remove,
        ),
        components(schemas(
            month::SettingsSource,
            month::FixedCostItem,
            month::CategoryUsage,
            month::ActivePlan,
            month::BudgetSummary,
            month::PutMonth,
            month::DayPoint,
            month::DaysResponse,
            categories::CategoryDto,
            categories::CreateCategory,
            categories::UpdateCategory,
            expenses::ExpenseDto,
            expenses::CreateExpense,
            expenses::UpdateExpense,
            recurring::RecurringCostDto,
            recurring::CreateCost,
            recurring::UpdateCost,
            recurring::CalendarItem,
            recurring::CalendarMonth,
            recurring::GroupTotal,
            recurring::CalendarResponse,
            loans::LoanDto,
            loans::LoanDetailDto,
            loans::ScheduleDto,
            loans::CreateLoan,
            loans::UpdateLoan,
            crate::domain::loan::Instalment,
            crate::domain::loan::Progress,
        ))
    )]
    struct Doc;
    Doc::openapi()
}
