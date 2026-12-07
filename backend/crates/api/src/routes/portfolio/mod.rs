//! Portfolio of an account: summary, categories, connections, holdings, transactions, PAC, alerts, imports, taxes.
//!
//! Every path lives under `/accounts/{account_id}`. Reads need `account.view` (and `balance.view` when they show
//! amounts); writes need `portfolio.write` on a writable account. Recording never moves money (D2), and totals,
//! allocation and adherence are always computed from holdings (D4).

use axum::Router;
use entity::{holdings, instruments, platforms};
use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, SqlErr};
use serde_json::json;
use utoipa::OpenApi;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    error::{ApiError, ApiResult},
    routes::catalog::find_visible_platform,
    state::AppState,
};

mod alerts;
mod categories;
mod connections;
mod csv_parse;
mod holdings_routes;
mod imports;
pub mod jobs;
mod recurring;
mod summary;
pub use summary::day_and_week_returns;
mod taxes;
pub mod transactions;

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(summary::router())
        .merge(categories::router())
        .merge(connections::router())
        .merge(holdings_routes::router())
        .merge(transactions::router())
        .merge(recurring::router())
        .merge(alerts::router())
        .merge(imports::router())
        .merge(taxes::router())
}

/// What a handler needs to see.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Access {
    /// `account.view`.
    View,
    /// `account.view` + `balance.view`.
    Amounts,
    /// `portfolio.write` on a writable account.
    Write,
}

async fn ctx(state: &AppState, user: &AuthUser, account_id: Uuid, access: Access) -> ApiResult<AccountCtx> {
    let ctx = authz::account(&state.db, user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    match access {
        Access::View => {}
        Access::Amounts => ctx.require(Permission::BalanceView)?,
        Access::Write => {
            ctx.require(Permission::PortfolioWrite)?;
            ctx.require_writable()?;
        }
    }
    Ok(ctx)
}

/// Field messages shared by the validations of this module (Italian, shown next to the field).
const MUST_BE_POSITIVE: &str = "Deve essere maggiore di zero";
const NOT_NEGATIVE: &str = "Non può essere negativo";
const NOT_IN_FUTURE: &str = "La data non può essere nel futuro";
const REQUIRED: &str = "Campo obbligatorio";
const UNKNOWN_KIND: &str = "Tipo non valido";
const HOLDING_CLOSED: &str = "La posizione è chiusa: si può solo consultare";

/// A 422 shaped like `validator` errors: `{ field: [{ code, message }] }`.
fn invalid(field: &str, message: impl Into<String>) -> ApiError {
    ApiError::Validation(json!({ field: [{ "code": "invalid", "message": message.into(), "params": {} }] }))
}

/// Check an enum-like string against the SQL CHECK values.
fn one_of(field: &str, value: &str, allowed: &[&str]) -> ApiResult<()> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(invalid(field, format!("Valore non valido: scegli tra {}", allowed.join(", "))))
    }
}

/// Unique violations become 409, foreign-key violations 409 too (the row is still referenced).
fn constraint_conflict(err: DbErr, message: &str) -> ApiError {
    match err.sql_err() {
        Some(SqlErr::UniqueConstraintViolation(_) | SqlErr::ForeignKeyConstraintViolation(_)) => {
            ApiError::Conflict(message.into())
        }
        _ => err.into(),
    }
}

/// A holding of this account, or 404.
async fn find_holding(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<holdings::Model> {
    holdings::Entity::find_by_id(id)
        .filter(holdings::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("holding"))
}

/// A catalog instrument referenced by a request body, or 422.
async fn find_instrument(db: &impl ConnectionTrait, field: &str, id: Uuid) -> ApiResult<instruments::Model> {
    instruments::Entity::find_by_id(id)
        .one(db)
        .await?
        .ok_or_else(|| invalid(field, "Strumento non trovato nel catalogo"))
}

/// A platform referenced by a request body, standard or the household's own, or 422 (also for another
/// household's platform, so its existence does not leak).
async fn find_platform(
    db: &impl ConnectionTrait,
    household_id: Uuid,
    field: &str,
    id: Uuid,
) -> ApiResult<platforms::Model> {
    find_visible_platform(db, household_id, id).await?.ok_or_else(|| invalid(field, "Piattaforma non trovata"))
}

/// `Some(Some(v))` = set, `Some(None)` = clear (JSON `null`), `None` = leave unchanged.
fn double_option<'de, T, D>(de: D) -> Result<Option<Option<T>>, D::Error>
where
    T: serde::Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    serde::Deserialize::deserialize(de).map(Some)
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(
            summary::summary,
            summary::history,
            summary::take_snapshot,
            categories::list,
            categories::create,
            categories::update,
            categories::remove,
            connections::list,
            connections::create,
            connections::update,
            connections::remove,
            connections::sync,
            holdings_routes::list,
            holdings_routes::create,
            holdings_routes::detail,
            holdings_routes::update,
            holdings_routes::close,
            transactions::list,
            transactions::create,
            transactions::reverse_handler,
            recurring::list,
            recurring::create,
            recurring::update,
            recurring::remove,
            alerts::list,
            alerts::create,
            alerts::update,
            alerts::remove,
            imports::list,
            imports::create,
            imports::create_csv,
            imports::detail,
            imports::confirm,
            imports::reject,
            taxes::taxes,
        ),
        components(schemas(
            summary::PlanRef,
            summary::PlatformSlice,
            summary::Counts,
            summary::SummaryDto,
            summary::HistoryPoint,
            summary::HistoryDto,
            summary::SnapshotDto,
            crate::domain::performance::Performance,
            crate::domain::valuation::Allocation,
            crate::domain::valuation::CategoryAllocation,
            categories::CategoryDto,
            categories::CreateCategory,
            categories::UpdateCategory,
            connections::ConnectionDto,
            connections::CreateConnection,
            connections::UpdateConnection,
            holdings_routes::CategoryRef,
            holdings_routes::InstrumentRef,
            holdings_routes::HoldingDto,
            holdings_routes::HoldingDetailDto,
            holdings_routes::CreateHolding,
            holdings_routes::UpdateHolding,
            transactions::TransactionDto,
            transactions::HoldingStateDto,
            transactions::RecordedDto,
            transactions::TransactionPage,
            transactions::CreateTransaction,
            transactions::ReverseRequest,
            recurring::RecurringDto,
            recurring::CreateRecurring,
            recurring::UpdateRecurring,
            alerts::AlertDto,
            alerts::CreateAlert,
            alerts::UpdateAlert,
            imports::ParsedRow,
            imports::ImportRowInput,
            imports::CreateImport,
            imports::SelectedRow,
            imports::ConfirmImport,
            imports::ImportRowDto,
            imports::ImportDto,
            imports::CsvImport,
            csv_parse::Detection,
            taxes::GainLine,
            taxes::GainSection,
            taxes::RealizedSell,
            taxes::StampDutyLine,
            taxes::StampDuty,
            taxes::FundCostLine,
            taxes::FundCosts,
            taxes::TaxTotals,
            taxes::IncomeSummary,
            taxes::LossCarryForward,
            taxes::TaxReport,
            crate::domain::tax::TaxRegime,
            crate::domain::tax::IncomeClass,
            crate::domain::tax::LossPool,
        ))
    )]
    struct Doc;
    Doc::openapi()
}
