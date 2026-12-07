//! Asset categories of an account (the allocation buckets plans set targets on).

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch},
};
use entity::{allocation_targets, asset_categories, holdings, plan_items};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{Access, constraint_conflict, ctx, invalid, one_of};
use crate::{
    audit,
    auth::AuthUser,
    domain::category,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/categories", get(list).post(create))
        .route("/accounts/{account_id}/categories/{id}", patch(update).delete(remove))
}

/// An allocation bucket of the account (ETF core, thematic, cash...).
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AssetCategory)]
pub struct CategoryDto {
    pub id: Uuid,
    #[schema(example = "etf-core")]
    pub key: String,
    #[schema(example = "ETF core")]
    pub label: String,
    /// Theme color token.
    #[schema(example = "primary")]
    pub color: String,
    /// Display order, ascending.
    pub sort: i32,
    /// What the category holds, for the rules that must not depend on the key: `cash`, `equity`, `bond`,
    /// `thematic`, `crypto`, `trading`, `commodity`, `real_estate`, `other`.
    #[schema(example = "equity")]
    pub role: String,
}

impl From<asset_categories::Model> for CategoryDto {
    fn from(c: asset_categories::Model) -> Self {
        Self { id: c.id, key: c.key, label: c.label, color: c.color, sort: c.sort, role: c.role }
    }
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreateAssetCategory)]
pub struct CreateCategory {
    /// Lowercase slug: `a-z`, `0-9`, `-`, `_`; unique in the account.
    #[validate(length(min = 1, max = 40, message = "La chiave deve avere da 1 a 40 caratteri"))]
    #[schema(min_length = 1, max_length = 40, example = "etf-core")]
    pub key: String,
    #[validate(length(min = 1, max = 60, message = "Il nome deve avere da 1 a 60 caratteri"))]
    #[schema(min_length = 1, max_length = 60, example = "ETF core")]
    pub label: String,
    #[validate(length(min = 1, max = 30, message = "Il colore deve avere da 1 a 30 caratteri"))]
    #[schema(min_length = 1, max_length = 30, example = "primary")]
    pub color: String,
    /// Defaults to last.
    pub sort: Option<i32>,
    /// `cash`, `equity`, `bond`, `thematic`, `crypto`, `trading`, `commodity`, `real_estate`, `other`. When absent it
    /// is guessed from the key and the label ("Obbligazioni" → `bond`, "Immobili" → `real_estate`, else `other`).
    #[schema(example = "bond")]
    pub role: Option<String>,
}

/// Category changes; absent fields are kept. The key cannot change.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = UpdateAssetCategory)]
pub struct UpdateCategory {
    #[validate(length(min = 1, max = 60, message = "Il nome deve avere da 1 a 60 caratteri"))]
    #[schema(min_length = 1, max_length = 60)]
    pub label: Option<String>,
    #[validate(length(min = 1, max = 30, message = "Il colore deve avere da 1 a 30 caratteri"))]
    #[schema(min_length = 1, max_length = 30)]
    pub color: Option<String>,
    pub sort: Option<i32>,
    /// `cash`, `equity`, `bond`, `thematic`, `crypto`, `trading`, `commodity`, `real_estate`, `other`.
    pub role: Option<String>,
}

fn is_slug(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

async fn find(db: &impl sea_orm::ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<asset_categories::Model> {
    asset_categories::Entity::find_by_id(id)
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("category"))
}

/// The account's asset categories, in display order.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/categories",
    operation_id = "listAssetCategories",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Categorie del portafoglio", body = Vec<CategoryDto>),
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
    ctx(&state, &user, account_id, Access::View).await?;
    let rows = asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .order_by_asc(asset_categories::Column::Sort)
        .order_by_asc(asset_categories::Column::Label)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Add an asset category.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/categories",
    operation_id = "createAssetCategory",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateCategory,
    responses(
        (status = 201, description = "Categoria creata", body = CategoryDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Esiste già una categoria con questa chiave", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Chiave, nome, colore o ruolo non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateCategory>,
) -> ApiResult<(StatusCode, Json<CategoryDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let key = req.key.trim();
    if !is_slug(key) {
        return Err(invalid("key", "Usa solo lettere minuscole, cifre, «-» o «_»"));
    }
    let role = match req.role.as_deref() {
        Some(r) => {
            one_of("role", r, category::ROLES)?;
            r.to_owned()
        }
        None => category::infer_role(key, req.label.trim()).to_owned(),
    };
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
        role: Set(role),
    }
    .insert(&txn)
    .await
    .map_err(|e| constraint_conflict(e, "Esiste già una categoria con questa chiave"))?;
    let dto = CategoryDto::from(row);
    audit::Event::on(&ctx, "category.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Rename, recolor, reorder or change the role of an asset category.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/categories/{id}",
    operation_id = "updateAssetCategory",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Categoria"),
    ),
    request_body = UpdateCategory,
    responses(
        (status = 200, description = "Categoria aggiornata", body = CategoryDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o categoria non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Nome, colore o ruolo non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateCategory>,
) -> ApiResult<Json<CategoryDto>> {
    req.validate()?;
    if let Some(r) = req.role.as_deref() {
        one_of("role", r, category::ROLES)?;
    }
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
    if let Some(r) = req.role {
        am.role = Set(r);
    }
    let txn = state.db.begin().await?;
    let dto = CategoryDto::from(am.update(&txn).await?);
    audit::Event::on(&ctx, "category.updated", Some(id)).before(&before).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete an asset category that no holding or plan uses.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/categories/{id}",
    operation_id = "deleteAssetCategory",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Categoria"),
    ),
    responses(
        (status = 204, description = "Categoria eliminata"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o categoria non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "La categoria ha ancora posizioni o è usata da un piano", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    let db = &state.db;
    // Closed holdings count too: their history still points at the category.
    if holdings::Entity::find().filter(holdings::Column::CategoryId.eq(id)).count(db).await? > 0 {
        return Err(ApiError::Conflict("La categoria ha ancora delle posizioni: spostale prima".into()));
    }
    let targets =
        allocation_targets::Entity::find().filter(allocation_targets::Column::CategoryId.eq(id)).count(db).await?;
    let items = plan_items::Entity::find().filter(plan_items::Column::CategoryId.eq(id)).count(db).await?;
    if targets + items > 0 {
        return Err(ApiError::Conflict("La categoria è usata da un piano".into()));
    }
    let txn = state.db.begin().await?;
    let before = CategoryDto::from(existing.clone());
    asset_categories::Entity::delete_by_id(id)
        .exec(&txn)
        .await
        .map_err(|e| constraint_conflict(e, "La categoria è ancora in uso"))?;
    audit::Event::on(&ctx, "category.deleted", Some(id)).before(&before).record(&txn).await?;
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
