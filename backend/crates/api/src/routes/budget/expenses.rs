//! Expenses: what was spent, on which day, in which budget category (manual entries, imports or bank sync).

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, patch},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::expenses;
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{categories, double_option, invalid, positive, read_ctx, write_ctx};
use crate::{
    audit,
    auth::AuthUser,
    domain::{month, valuation::money},
    error::{ApiError, ApiResult},
    state::AppState,
};

const SOURCES: &[&str] = &["manual", "sync", "import"];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/expenses", get(list).post(create))
        .route("/accounts/{account_id}/expenses/{id}", patch(update).delete(remove))
}

/// Money spent on a day, in a budget category or uncategorised.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Expense)]
pub struct ExpenseDto {
    pub id: Uuid,
    pub day: NaiveDate,
    /// EUR, positive.
    #[schema(example = 42.5)]
    pub amount: Decimal,
    #[schema(example = "Supermercato")]
    pub description: String,
    pub budget_category_id: Option<Uuid>,
    /// `manual`, `sync`, `import`.
    #[schema(example = "manual")]
    pub source: String,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
}

impl From<expenses::Model> for ExpenseDto {
    fn from(m: expenses::Model) -> Self {
        Self {
            id: m.id,
            day: m.day,
            amount: money(m.amount),
            description: m.description,
            budget_category_id: m.budget_category_id,
            source: m.source,
            created_by: m.created_by,
            created_at: m.created_at,
        }
    }
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// `YYYY-MM`.
    #[param(example = "2026-12")]
    pub month: Option<String>,
    /// A category id, or `none` for uncategorised expenses.
    pub category: Option<String>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateExpense {
    pub day: NaiveDate,
    /// EUR, greater than 0.
    #[schema(example = 42.5)]
    pub amount: Decimal,
    #[validate(length(min = 1, max = 200))]
    #[schema(min_length = 1, max_length = 200, example = "Supermercato")]
    pub description: String,
    pub budget_category_id: Option<Uuid>,
    /// `manual` (default), `sync`, `import`.
    pub source: Option<String>,
}

/// Expense changes; absent fields are kept.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateExpense {
    pub day: Option<NaiveDate>,
    /// EUR, greater than 0.
    pub amount: Option<Decimal>,
    #[validate(length(min = 1, max = 200))]
    #[schema(min_length = 1, max_length = 200)]
    pub description: Option<String>,
    /// `null` unlinks the expense from its category.
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<Uuid>)]
    pub budget_category_id: Option<Option<Uuid>>,
}

/// Expenses of `account_id` with `day` in `[from, to)`.
pub async fn in_range(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    from: NaiveDate,
    to: NaiveDate,
) -> ApiResult<Vec<expenses::Model>> {
    Ok(expenses::Entity::find()
        .filter(expenses::Column::AccountId.eq(account_id))
        .filter(expenses::Column::Day.gte(from))
        .filter(expenses::Column::Day.lt(to))
        .all(db)
        .await?)
}

async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<expenses::Model> {
    expenses::Entity::find_by_id(id)
        .filter(expenses::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("expense"))
}

/// The account's expenses, newest first, optionally for one month and one category.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/expenses",
    operation_id = "listExpenses",
    tag = "budget",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), ListQuery),
    responses(
        (status = 200, description = "Spese, dalla più recente", body = Vec<ExpenseDto>),
        (status = 400, description = "Mese o categoria non validi", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<ExpenseDto>>> {
    let ctx = read_ctx(&state, &user, account_id).await?;
    let mut query = expenses::Entity::find().filter(expenses::Column::AccountId.eq(ctx.account_id()));
    if let Some(m) = q.month.as_deref() {
        let from = month::parse(m)?;
        query = query.filter(expenses::Column::Day.gte(from)).filter(expenses::Column::Day.lt(month::add(from, 1)));
    }
    match q.category.as_deref() {
        None | Some("") => {}
        Some("none") => query = query.filter(expenses::Column::BudgetCategoryId.is_null()),
        Some(id) => {
            let id: Uuid = id
                .parse()
                .map_err(|_| ApiError::BadRequest(format!("Categoria non valida: «{id}» (serve un id o `none`)")))?;
            query = query.filter(expenses::Column::BudgetCategoryId.eq(id));
        }
    }
    let rows =
        query.order_by_desc(expenses::Column::Day).order_by_desc(expenses::Column::CreatedAt).all(&state.db).await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Record an expense.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/expenses",
    operation_id = "createExpense",
    tag = "budget",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateExpense,
    responses(
        (status = 201, description = "Spesa registrata", body = ExpenseDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o categoria non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateExpense>,
) -> ApiResult<(StatusCode, Json<ExpenseDto>)> {
    req.validate()?;
    positive("amount", req.amount)?;
    let source = req.source.unwrap_or_else(|| "manual".into());
    if !SOURCES.contains(&source.as_str()) {
        return Err(invalid("source", "one_of", "Origine non valida: usa manual, sync o import"));
    }
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    if let Some(category_id) = req.budget_category_id {
        categories::find(&txn, ctx.account_id(), category_id).await?;
    }
    let row = expenses::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(ctx.account_id()),
        budget_category_id: Set(req.budget_category_id),
        day: Set(req.day),
        amount: Set(req.amount),
        description: Set(req.description.trim().to_owned()),
        source: Set(source),
        created_by: Set(Some(ctx.person_id())),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    let dto = ExpenseDto::from(row);
    audit::Event::on(&ctx, "expense.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Edit an expense.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/expenses/{id}",
    operation_id = "updateExpense",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Spesa"),
    ),
    request_body = UpdateExpense,
    responses(
        (status = 200, description = "Spesa aggiornata", body = ExpenseDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto, spesa o categoria non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateExpense>,
) -> ApiResult<Json<ExpenseDto>> {
    req.validate()?;
    if let Some(amount) = req.amount {
        positive("amount", amount)?;
    }
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let current = find(&txn, ctx.account_id(), id).await?;
    let before = ExpenseDto::from(current.clone());
    let mut active = current.into_active_model();
    if let Some(day) = req.day {
        active.day = Set(day);
    }
    if let Some(amount) = req.amount {
        active.amount = Set(amount);
    }
    if let Some(description) = req.description {
        active.description = Set(description.trim().to_owned());
    }
    if let Some(category) = req.budget_category_id {
        if let Some(category_id) = category {
            categories::find(&txn, ctx.account_id(), category_id).await?;
        }
        active.budget_category_id = Set(category);
    }
    let dto = ExpenseDto::from(active.update(&txn).await?);
    audit::Event::on(&ctx, "expense.updated", Some(id)).before(&before).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete an expense.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/expenses/{id}",
    operation_id = "deleteExpense",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Spesa"),
    ),
    responses(
        (status = 204, description = "Spesa eliminata"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o spesa non trovati", body = crate::openapi::ErrorResponse),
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
    let before = ExpenseDto::from(current.clone());
    expenses::Entity::delete_by_id(current.id).exec(&txn).await?;
    audit::Event::on(&ctx, "expense.deleted", Some(id)).before(&before).record(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
