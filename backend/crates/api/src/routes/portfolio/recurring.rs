//! PAC (piani di accumulo): a monthly amount on an instrument, on a day of the month. Recording the actual buys
//! is a `pac` transaction; this only describes the schedule.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, patch},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{instruments, recurring_investments};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{Access, ctx, double_option, find_instrument, find_platform, invalid};
use crate::{
    audit,
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/accounts/{account_id}/recurring-investments",
            get(list).post(create),
        )
        .route(
            "/accounts/{account_id}/recurring-investments/{id}",
            patch(update).delete(remove),
        )
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringDto {
    pub id: Uuid,
    pub instrument_id: Uuid,
    pub instrument_name: Option<String>,
    pub ticker: Option<String>,
    pub platform_id: Option<Uuid>,
    pub amount: Decimal,
    pub day_of_month: i32,
    pub active: bool,
    pub created_at: DateTime<FixedOffset>,
}

impl RecurringDto {
    fn new(r: recurring_investments::Model, instrument: Option<&instruments::Model>) -> Self {
        Self {
            id: r.id,
            instrument_id: r.instrument_id,
            instrument_name: instrument.map(|i| i.name.clone()),
            ticker: instrument.map(|i| i.ticker.clone()),
            platform_id: r.platform_id,
            amount: r.amount,
            day_of_month: r.day_of_month,
            active: r.active,
            created_at: r.created_at,
        }
    }
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateRecurring {
    pub instrument_id: Uuid,
    pub platform_id: Option<Uuid>,
    pub amount: Decimal,
    #[validate(range(min = 1, max = 28))]
    pub day_of_month: i32,
    pub active: Option<bool>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateRecurring {
    #[serde(default, deserialize_with = "double_option")]
    pub platform_id: Option<Option<Uuid>>,
    pub amount: Option<Decimal>,
    #[validate(range(min = 1, max = 28))]
    pub day_of_month: Option<i32>,
    pub active: Option<bool>,
}

async fn find(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    id: Uuid,
) -> ApiResult<recurring_investments::Model> {
    recurring_investments::Entity::find_by_id(id)
        .filter(recurring_investments::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("recurring investment"))
}

async fn dto(
    db: &impl ConnectionTrait,
    r: recurring_investments::Model,
) -> ApiResult<RecurringDto> {
    let instrument = instruments::Entity::find_by_id(r.instrument_id)
        .one(db)
        .await?;
    Ok(RecurringDto::new(r, instrument.as_ref()))
}

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<RecurringDto>>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let rows = recurring_investments::Entity::find()
        .filter(recurring_investments::Column::AccountId.eq(account_id))
        .order_by_asc(recurring_investments::Column::DayOfMonth)
        .find_also_related(instruments::Entity)
        .all(&state.db)
        .await?;
    Ok(Json(
        rows.into_iter()
            .map(|(r, i)| RecurringDto::new(r, i.as_ref()))
            .collect(),
    ))
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateRecurring>,
) -> ApiResult<(StatusCode, Json<RecurringDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    if req.amount <= Decimal::ZERO {
        return Err(invalid("amount", "must be > 0"));
    }
    find_instrument(&state.db, "instrumentId", req.instrument_id).await?;
    if let Some(p) = req.platform_id {
        find_platform(&state.db, "platformId", p).await?;
    }
    let txn = state.db.begin().await?;
    let row = recurring_investments::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        instrument_id: Set(req.instrument_id),
        platform_id: Set(req.platform_id),
        amount: Set(req.amount),
        day_of_month: Set(req.day_of_month),
        active: Set(req.active.unwrap_or(true)),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    let dto = dto(&txn, row).await?;
    audit::Event::on(&ctx, "recurring_investment.created", Some(dto.id))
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
    Json(req): Json<UpdateRecurring>,
) -> ApiResult<Json<RecurringDto>> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    if req.amount.is_some_and(|a| a <= Decimal::ZERO) {
        return Err(invalid("amount", "must be > 0"));
    }
    if let Some(Some(p)) = req.platform_id {
        find_platform(&state.db, "platformId", p).await?;
    }
    let existing = find(&state.db, account_id, id).await?;
    let before = existing.clone();
    let mut am = existing.into_active_model();
    if let Some(p) = req.platform_id {
        am.platform_id = Set(p);
    }
    if let Some(a) = req.amount {
        am.amount = Set(a);
    }
    if let Some(d) = req.day_of_month {
        am.day_of_month = Set(d);
    }
    if let Some(a) = req.active {
        am.active = Set(a);
    }
    let txn = state.db.begin().await?;
    let dto = dto(&txn, am.update(&txn).await?).await?;
    audit::Event::on(&ctx, "recurring_investment.updated", Some(id))
        .before(serde_json::json!({ "amount": before.amount, "dayOfMonth": before.day_of_month, "active": before.active }))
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
    let txn = state.db.begin().await?;
    recurring_investments::Entity::delete_by_id(existing.id)
        .exec(&txn)
        .await?;
    audit::Event::on(&ctx, "recurring_investment.deleted", Some(id))
        .before(serde_json::json!({ "instrumentId": existing.instrument_id, "amount": existing.amount }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
