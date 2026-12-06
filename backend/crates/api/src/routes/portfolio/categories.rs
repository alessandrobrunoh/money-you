//! Asset categories of an account (the allocation buckets plans set targets on).

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, patch},
};
use entity::{allocation_targets, asset_categories, holdings, plan_items};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
    QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{Access, constraint_conflict, ctx, invalid};
use crate::{
    audit,
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/categories", get(list).post(create))
        .route(
            "/accounts/{account_id}/categories/{id}",
            patch(update).delete(remove),
        )
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryDto {
    pub id: Uuid,
    pub key: String,
    pub label: String,
    pub color: String,
    pub sort: i32,
}

impl From<asset_categories::Model> for CategoryDto {
    fn from(c: asset_categories::Model) -> Self {
        Self {
            id: c.id,
            key: c.key,
            label: c.label,
            color: c.color,
            sort: c.sort,
        }
    }
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCategory {
    /// Lowercase slug: `a-z`, `0-9`, `-`, `_`.
    #[validate(length(min = 1, max = 40))]
    pub key: String,
    #[validate(length(min = 1, max = 60))]
    pub label: String,
    #[validate(length(min = 1, max = 30))]
    pub color: String,
    pub sort: Option<i32>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateCategory {
    #[validate(length(min = 1, max = 60))]
    pub label: Option<String>,
    #[validate(length(min = 1, max = 30))]
    pub color: Option<String>,
    pub sort: Option<i32>,
}

fn is_slug(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

async fn find(
    db: &impl sea_orm::ConnectionTrait,
    account_id: Uuid,
    id: Uuid,
) -> ApiResult<asset_categories::Model> {
    asset_categories::Entity::find_by_id(id)
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("category"))
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<CategoryDto>>> {
    ctx(&state, &user, account_id, Access::View).await?;
    let rows = asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .order_by_asc(asset_categories::Column::Sort)
        .order_by_asc(asset_categories::Column::Label)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateCategory>,
) -> ApiResult<(StatusCode, Json<CategoryDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let key = req.key.trim();
    if !is_slug(key) {
        return Err(invalid("key", "use lowercase letters, digits, `-` or `_`"));
    }
    let sort = match req.sort {
        Some(s) => s,
        None => {
            asset_categories::Entity::find()
                .filter(asset_categories::Column::AccountId.eq(account_id))
                .count(&state.db)
                .await? as i32
        }
    };
    let txn = state.db.begin().await?;
    let row = asset_categories::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        key: Set(key.to_owned()),
        label: Set(req.label.trim().to_owned()),
        color: Set(req.color.trim().to_owned()),
        sort: Set(sort),
    }
    .insert(&txn)
    .await
    .map_err(|e| constraint_conflict(e, "a category with this key already exists"))?;
    let dto = CategoryDto::from(row);
    audit::Event::on(&ctx, "category.created", Some(dto.id))
        .after(&dto)
        .record(&txn)
        .await?;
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
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    let before = CategoryDto::from(existing.clone());
    let mut am = existing.into_active_model();
    if let Some(l) = req.label {
        am.label = Set(l.trim().to_owned());
    }
    if let Some(c) = req.color {
        am.color = Set(c.trim().to_owned());
    }
    if let Some(s) = req.sort {
        am.sort = Set(s);
    }
    let txn = state.db.begin().await?;
    let dto = CategoryDto::from(am.update(&txn).await?);
    audit::Event::on(&ctx, "category.updated", Some(id))
        .before(&before)
        .after(&dto)
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    let db = &state.db;
    // Closed holdings count too: their history still points at the category.
    if holdings::Entity::find()
        .filter(holdings::Column::CategoryId.eq(id))
        .count(db)
        .await?
        > 0
    {
        return Err(ApiError::Conflict(
            "the category still has holdings; move them first".into(),
        ));
    }
    let targets = allocation_targets::Entity::find()
        .filter(allocation_targets::Column::CategoryId.eq(id))
        .count(db)
        .await?;
    let items = plan_items::Entity::find()
        .filter(plan_items::Column::CategoryId.eq(id))
        .count(db)
        .await?;
    if targets + items > 0 {
        return Err(ApiError::Conflict("the category is used by a plan".into()));
    }
    let txn = state.db.begin().await?;
    let before = CategoryDto::from(existing.clone());
    asset_categories::Entity::delete_by_id(id)
        .exec(&txn)
        .await
        .map_err(|e| constraint_conflict(e, "the category is still referenced"))?;
    audit::Event::on(&ctx, "category.deleted", Some(id))
        .before(&before)
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    #[test]
    fn slugs() {
        assert!(super::is_slug("etf-core"));
        assert!(super::is_slug("real_estate2"));
        assert!(!super::is_slug("ETF"));
        assert!(!super::is_slug("a b"));
    }
}
