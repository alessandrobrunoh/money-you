//! Budget categories ("Categorie · tetto in €"): a label, an icon and a monthly cap.

use axum::{
    Json, Router,
    extract::{Path, State},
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryDto {
    pub id: Uuid,
    pub label: String,
    pub icon: String,
    pub monthly_cap: Decimal,
    pub sort: i32,
}

impl From<budget_categories::Model> for CategoryDto {
    fn from(m: budget_categories::Model) -> Self {
        Self { id: m.id, label: m.label, icon: m.icon, monthly_cap: money(m.monthly_cap), sort: m.sort }
    }
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct CreateCategory {
    #[validate(length(min = 1, max = 80))]
    pub label: String,
    #[validate(length(min = 1, max = 60))]
    pub icon: Option<String>,
    pub monthly_cap: Decimal,
    pub sort: Option<i32>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCategory {
    #[validate(length(min = 1, max = 80))]
    pub label: Option<String>,
    #[validate(length(min = 1, max = 60))]
    pub icon: Option<String>,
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

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<CategoryDto>>> {
    let ctx = read_ctx(&state, &user, account_id).await?;
    Ok(Json(load(&state.db, ctx.account_id()).await?.into_iter().map(Into::into).collect()))
}

async fn create(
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

async fn update(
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
async fn remove(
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
