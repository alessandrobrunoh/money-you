//! Budget categories ("Categorie · tetto in €"): a label, an icon and a monthly cap.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch},
};
use entity::{budget_categories, expenses};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{non_negative, read_ctx, write_ctx};
use crate::{
    audit,
    auth::AuthUser,
    domain::valuation::money,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/budget/categories", get(list).post(create))
        .route("/accounts/{account_id}/budget/categories/{id}", patch(update).delete(remove))
}

/// A spending category with its monthly cap.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = BudgetCategory)]
pub struct CategoryDto {
    pub id: Uuid,
    #[schema(example = "Spesa")]
    pub label: String,
    #[schema(example = "shopping_cart")]
    pub icon: String,
    /// EUR per month.
    #[schema(example = 450)]
    pub monthly_cap: Decimal,
    pub sort: i32,
}

impl From<budget_categories::Model> for CategoryDto {
    fn from(m: budget_categories::Model) -> Self {
        Self { id: m.id, label: m.label, icon: m.icon, monthly_cap: money(m.monthly_cap), sort: m.sort }
    }
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = CreateBudgetCategory)]
pub struct CreateCategory {
    #[validate(length(min = 1, max = 80))]
    #[schema(min_length = 1, max_length = 80, example = "Spesa")]
    pub label: String,
    /// Defaults to `category`.
    #[validate(length(min = 1, max = 60))]
    #[schema(min_length = 1, max_length = 60)]
    pub icon: Option<String>,
    /// EUR per month, ≥ 0.
    #[schema(example = 450)]
    pub monthly_cap: Decimal,
    /// Defaults to after the last category.
    pub sort: Option<i32>,
}

/// Category changes; absent fields are kept.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateBudgetCategory)]
pub struct UpdateCategory {
    #[validate(length(min = 1, max = 80))]
    #[schema(min_length = 1, max_length = 80)]
    pub label: Option<String>,
    #[validate(length(min = 1, max = 60))]
    #[schema(min_length = 1, max_length = 60)]
    pub icon: Option<String>,
    /// EUR per month, ≥ 0.
    pub monthly_cap: Option<Decimal>,
    pub sort: Option<i32>,
}

/// The account's categories in display order.
pub async fn load(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Vec<budget_categories::Model>> {
    Ok(budget_categories::Entity::find()
        .filter(budget_categories::Column::AccountId.eq(account_id))
        .order_by_asc(budget_categories::Column::Sort)
        .order_by_asc(budget_categories::Column::Label)
        .all(db)
        .await?)
}

/// One category of the account, or 404 (no IDOR across accounts).
pub async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<budget_categories::Model> {
    budget_categories::Entity::find_by_id(id)
        .filter(budget_categories::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("budget category"))
}

/// The account's budget categories in display order.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/budget/categories",
    operation_id = "listBudgetCategories",
    tag = "budget",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Categorie del budget", body = Vec<CategoryDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<CategoryDto>>> {
    let ctx = read_ctx(&state, &user, account_id).await?;
    Ok(Json(load(&state.db, ctx.account_id()).await?.into_iter().map(Into::into).collect()))
}

/// Add a budget category.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/budget/categories",
    operation_id = "createBudgetCategory",
    tag = "budget",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateCategory,
    responses(
        (status = 201, description = "Categoria creata", body = CategoryDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateCategory>,
) -> ApiResult<(StatusCode, Json<CategoryDto>)> {
    req.validate()?;
    non_negative("monthlyCap", req.monthly_cap)?;
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let sort = match req.sort {
        Some(s) => s,
        None => {
            let max: Option<i32> = budget_categories::Entity::find()
                .select_only()
                .column_as(budget_categories::Column::Sort.max(), "max")
                .filter(budget_categories::Column::AccountId.eq(ctx.account_id()))
                .into_tuple::<Option<i32>>()
                .one(&txn)
                .await?
                .flatten();
            max.map_or(0, |m| m + 1)
        }
    };
    let row = budget_categories::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(ctx.account_id()),
        label: Set(req.label.trim().to_owned()),
        icon: Set(req.icon.unwrap_or_else(|| "category".into())),
        monthly_cap: Set(req.monthly_cap),
        sort: Set(sort),
    }
    .insert(&txn)
    .await?;
    let dto = CategoryDto::from(row);
    audit::Event::on(&ctx, "budget_category.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Edit a budget category.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/budget/categories/{id}",
    operation_id = "updateBudgetCategory",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Categoria del budget"),
    ),
    request_body = UpdateCategory,
    responses(
        (status = 200, description = "Categoria aggiornata", body = CategoryDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o categoria non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateCategory>,
) -> ApiResult<Json<CategoryDto>> {
    req.validate()?;
    if let Some(cap) = req.monthly_cap {
        non_negative("monthlyCap", cap)?;
    }
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let current = find(&txn, ctx.account_id(), id).await?;
    let before = CategoryDto::from(current.clone());
    let mut active = current.into_active_model();
    if let Some(label) = req.label {
        active.label = Set(label.trim().to_owned());
    }
    if let Some(icon) = req.icon {
        active.icon = Set(icon);
    }
    if let Some(cap) = req.monthly_cap {
        active.monthly_cap = Set(cap);
    }
    if let Some(sort) = req.sort {
        active.sort = Set(sort);
    }
    let dto = CategoryDto::from(active.update(&txn).await?);
    audit::Event::on(&ctx, "budget_category.updated", Some(id)).before(&before).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete a category; its expenses stay, uncategorised.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/budget/categories/{id}",
    operation_id = "deleteBudgetCategory",
    tag = "budget",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Categoria del budget"),
    ),
    responses(
        (status = 204, description = "Categoria eliminata; le sue spese restano senza categoria"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o categoria non trovati", body = crate::openapi::ErrorResponse),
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
    let before = CategoryDto::from(current.clone());
    expenses::Entity::update_many()
        .col_expr(expenses::Column::BudgetCategoryId, Expr::value(Option::<Uuid>::None))
        .filter(expenses::Column::AccountId.eq(ctx.account_id()))
        .filter(expenses::Column::BudgetCategoryId.eq(id))
        .exec(&txn)
        .await?;
    budget_categories::Entity::delete_by_id(current.id).exec(&txn).await?;
    audit::Event::on(&ctx, "budget_category.deleted", Some(id)).before(&before).record(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
