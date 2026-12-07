//! PAC (piani di accumulo): a monthly amount on an instrument, on a day of the month. Recording the actual buys
//! is a `pac` transaction; this only describes the schedule.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{instruments, recurring_investments};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{Access, MUST_BE_POSITIVE, ctx, double_option, find_instrument, find_platform, invalid};
use crate::{
    audit,
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/recurring-investments", get(list).post(create))
        .route("/accounts/{account_id}/recurring-investments/{id}", patch(update).delete(remove))
}

/// A PAC: a monthly amount invested in an instrument on a day of the month.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RecurringInvestment)]
pub struct RecurringDto {
    pub id: Uuid,
    pub instrument_id: Uuid,
    pub instrument_name: Option<String>,
    pub ticker: Option<String>,
    pub platform_id: Option<Uuid>,
    /// EUR per month.
    #[schema(example = 200)]
    pub amount: Decimal,
    #[schema(example = 5)]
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

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreateRecurringInvestment)]
pub struct CreateRecurring {
    pub instrument_id: Uuid,
    pub platform_id: Option<Uuid>,
    /// EUR per month, > 0.
    #[schema(example = 200)]
    pub amount: Decimal,
    #[validate(range(min = 1, max = 28, message = "Scegli un giorno tra 1 e 28"))]
    #[schema(minimum = 1, maximum = 28, example = 5)]
    pub day_of_month: i32,
    /// Defaults to `true`.
    pub active: Option<bool>,
}

/// PAC changes; absent fields are kept, `null` clears `platformId`. The instrument cannot change.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = UpdateRecurringInvestment)]
pub struct UpdateRecurring {
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<Uuid>)]
    pub platform_id: Option<Option<Uuid>>,
    pub amount: Option<Decimal>,
    #[validate(range(min = 1, max = 28, message = "Scegli un giorno tra 1 e 28"))]
    #[schema(minimum = 1, maximum = 28)]
    pub day_of_month: Option<i32>,
    pub active: Option<bool>,
}

async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<recurring_investments::Model> {
    recurring_investments::Entity::find_by_id(id)
        .filter(recurring_investments::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("recurring investment"))
}

async fn dto(db: &impl ConnectionTrait, r: recurring_investments::Model) -> ApiResult<RecurringDto> {
    let instrument = instruments::Entity::find_by_id(r.instrument_id).one(db).await?;
    Ok(RecurringDto::new(r, instrument.as_ref()))
}

/// The account's PACs, by day of the month.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/recurring-investments",
    operation_id = "listRecurringInvestments",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Piani di accumulo", body = Vec<RecurringDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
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
    Ok(Json(rows.into_iter().map(|(r, i)| RecurringDto::new(r, i.as_ref())).collect()))
}

/// Add a PAC.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/recurring-investments",
    operation_id = "createRecurringInvestment",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateRecurring,
    responses(
        (status = 201, description = "Piano di accumulo creato", body = RecurringDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Importo o giorno non validi, o strumento o piattaforma non trovati", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateRecurring>,
) -> ApiResult<(StatusCode, Json<RecurringDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    if req.amount <= Decimal::ZERO {
        return Err(invalid("amount", MUST_BE_POSITIVE));
    }
    find_instrument(&state.db, "instrumentId", req.instrument_id).await?;
    if let Some(p) = req.platform_id {
        find_platform(&state.db, ctx.household_id(), "platformId", p).await?;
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
    audit::Event::on(&ctx, "recurring_investment.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Edit, pause or resume a PAC.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/recurring-investments/{id}",
    operation_id = "updateRecurringInvestment",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Piano di accumulo"),
    ),
    request_body = UpdateRecurring,
    responses(
        (status = 200, description = "Piano di accumulo aggiornato", body = RecurringDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano di accumulo non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Importo o giorno non validi, o piattaforma non trovata", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateRecurring>,
) -> ApiResult<Json<RecurringDto>> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    if req.amount.is_some_and(|a| a <= Decimal::ZERO) {
        return Err(invalid("amount", MUST_BE_POSITIVE));
    }
    if let Some(Some(p)) = req.platform_id {
        find_platform(&state.db, ctx.household_id(), "platformId", p).await?;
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
        .before(
            serde_json::json!({ "amount": before.amount, "dayOfMonth": before.day_of_month, "active": before.active }),
        )
        .after(&dto)
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete a PAC; recorded `pac` transactions stay.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/recurring-investments/{id}",
    operation_id = "deleteRecurringInvestment",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Piano di accumulo"),
    ),
    responses(
        (status = 204, description = "Piano di accumulo eliminato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano di accumulo non trovati", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    let txn = state.db.begin().await?;
    recurring_investments::Entity::delete_by_id(existing.id).exec(&txn).await?;
    audit::Event::on(&ctx, "recurring_investment.deleted", Some(id))
        .before(serde_json::json!({ "instrumentId": existing.instrument_id, "amount": existing.amount }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
