//! Portfolio of an account: summary, categories, connections, holdings, transactions, PAC, alerts, imports, taxes.
//!
//! Every path lives under `/accounts/{account_id}`. Reads need `account.view` (and `balance.view` when they show
//! amounts); writes need `portfolio.write` on a writable account. Recording never moves money (D2), and totals,
//! allocation and adherence are always computed from holdings (D4).

use axum::Router;
use entity::{holdings, instruments, platforms};
use sea_orm::{ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, SqlErr};
use serde_json::json;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    error::{ApiError, ApiResult},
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

/// A catalog platform referenced by a request body, or 422.
async fn find_platform(db: &impl ConnectionTrait, field: &str, id: Uuid) -> ApiResult<platforms::Model> {
    platforms::Entity::find_by_id(id)
        .one(db)
        .await?
        .ok_or_else(|| invalid(field, "Piattaforma non trovata nel catalogo"))
}

/// `Some(Some(v))` = set, `Some(None)` = clear (JSON `null`), `None` = leave unchanged.
fn double_option<'de, T, D>(de: D) -> Result<Option<Option<T>>, D::Error>
where
    T: serde::Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    serde::Deserialize::deserialize(de).map(Some)
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]). Filled in module by module.
pub fn openapi() -> utoipa::openapi::OpenApi {
    utoipa::openapi::OpenApi::default()
}
