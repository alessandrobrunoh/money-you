//! Price alerts: `below`/`above` a price, or `weight` when an instrument's share of the portfolio reaches a
//! threshold (percent). `triggered` is computed on read from the latest quote and the live valuation.

use std::collections::HashMap;

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{instruments, price_alerts};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{Access, MUST_BE_POSITIVE, ctx, find_instrument, invalid, one_of};
use crate::{
    audit,
    auth::AuthUser,
    domain::valuation::{self, pct, share_pct},
    error::{ApiError, ApiResult},
    routes::catalog::quotes_for,
    state::AppState,
};

pub const KINDS: [&str; 3] = ["below", "above", "weight"];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/alerts", get(list).post(create))
        .route("/accounts/{account_id}/alerts/{id}", patch(update).delete(remove))
}

/// A price or weight alert, with its current reading and whether it fires now.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PriceAlert)]
pub struct AlertDto {
    pub id: Uuid,
    pub instrument_id: Uuid,
    pub instrument_name: Option<String>,
    pub ticker: Option<String>,
    /// `below`, `above` (price in EUR) or `weight` (share of the portfolio, percent).
    #[schema(example = "below")]
    pub kind: String,
    #[schema(example = 100)]
    pub threshold: Decimal,
    pub active: bool,
    /// Latest price (`below`/`above`) or current weight in percent (`weight`).
    pub current: Option<Decimal>,
    /// Active and the current reading meets the threshold.
    pub triggered: bool,
    pub last_triggered_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreatePriceAlert)]
pub struct CreateAlert {
    pub instrument_id: Uuid,
    /// `below`, `above` or `weight`.
    #[schema(example = "below")]
    pub kind: String,
    /// > 0; at most 100 for `weight`.
    #[schema(example = 100)]
    pub threshold: Decimal,
    /// Defaults to `true`.
    pub active: Option<bool>,
}

/// Alert changes; absent fields are kept. The threshold is checked against the resulting kind.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = UpdatePriceAlert)]
pub struct UpdateAlert {
    /// `below`, `above` or `weight`.
    pub kind: Option<String>,
    pub threshold: Option<Decimal>,
    pub active: Option<bool>,
}

fn check_threshold(kind: &str, threshold: Decimal) -> ApiResult<()> {
    if threshold <= Decimal::ZERO {
        return Err(invalid("threshold", MUST_BE_POSITIVE));
    }
    if kind == "weight" && threshold > Decimal::ONE_HUNDRED {
        return Err(invalid("threshold", "Il peso è una percentuale: al massimo 100"));
    }
    Ok(())
}

/// Whether an alert fires for a current reading.
pub(super) fn fires(kind: &str, threshold: Decimal, current: Option<Decimal>) -> bool {
    match (kind, current) {
        ("below", Some(c)) => c <= threshold,
        ("above", Some(c)) | ("weight", Some(c)) => c >= threshold,
        _ => false,
    }
}

/// Current readings for alerts: price per instrument and weight per instrument (percent).
pub(super) struct Readings {
    prices: HashMap<Uuid, Decimal>,
    weights: HashMap<Uuid, Decimal>,
}

impl Readings {
    /// Latest price (`below`/`above`) or weight in percent (`weight`) for an alert.
    pub(super) fn current(&self, a: &price_alerts::Model) -> Option<Decimal> {
        match a.kind.as_str() {
            "weight" => Some(self.weights.get(&a.instrument_id).copied().unwrap_or_default()),
            _ => self.prices.get(&a.instrument_id).copied(),
        }
    }

    pub(super) async fn load(
        db: &impl ConnectionTrait,
        account_id: Uuid,
        instrument_ids: Vec<Uuid>,
    ) -> ApiResult<Self> {
        let prices = quotes_for(db, instrument_ids).await?.into_iter().map(|(id, q)| (id, q.price)).collect();
        let v = valuation::load(db, account_id).await?;
        let mut by_instrument: HashMap<Uuid, Decimal> = HashMap::new();
        for (h, value) in &v.holdings {
            if let Some(i) = h.instrument_id {
                *by_instrument.entry(i).or_default() += *value;
            }
        }
        let total = v.total();
        let weights = by_instrument.into_iter().map(|(i, value)| (i, pct(share_pct(value, total)))).collect();
        Ok(Self { prices, weights })
    }

    fn dto(&self, a: price_alerts::Model, instrument: Option<&instruments::Model>) -> AlertDto {
        let current = self.current(&a);
        AlertDto {
            id: a.id,
            instrument_id: a.instrument_id,
            instrument_name: instrument.map(|i| i.name.clone()),
            ticker: instrument.map(|i| i.ticker.clone()),
            triggered: a.active && fires(&a.kind, a.threshold, current),
            kind: a.kind,
            threshold: a.threshold,
            active: a.active,
            current,
            last_triggered_at: a.last_triggered_at,
            created_at: a.created_at,
        }
    }
}

async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<price_alerts::Model> {
    price_alerts::Entity::find_by_id(id)
        .filter(price_alerts::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("alert"))
}

async fn one_dto(db: &impl ConnectionTrait, account_id: Uuid, a: price_alerts::Model) -> ApiResult<AlertDto> {
    let instrument = instruments::Entity::find_by_id(a.instrument_id).one(db).await?;
    let readings = Readings::load(db, account_id, vec![a.instrument_id]).await?;
    Ok(readings.dto(a, instrument.as_ref()))
}

/// The account's alerts, oldest first, with their current readings.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/alerts",
    operation_id = "listPriceAlerts",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Avvisi", body = Vec<AlertDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<AlertDto>>> {
    ctx(&state, &user, account_id, Access::View).await?;
    let rows = price_alerts::Entity::find()
        .filter(price_alerts::Column::AccountId.eq(account_id))
        .order_by_asc(price_alerts::Column::CreatedAt)
        .find_also_related(instruments::Entity)
        .all(&state.db)
        .await?;
    let readings = Readings::load(&state.db, account_id, rows.iter().map(|(a, _)| a.instrument_id).collect()).await?;
    Ok(Json(rows.into_iter().map(|(a, i)| readings.dto(a, i.as_ref())).collect()))
}

/// Add a price or weight alert on an instrument.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/alerts",
    operation_id = "createPriceAlert",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateAlert,
    responses(
        (status = 201, description = "Avviso creato", body = AlertDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Tipo o soglia non validi, o strumento non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateAlert>,
) -> ApiResult<(StatusCode, Json<AlertDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    one_of("kind", &req.kind, &KINDS)?;
    check_threshold(&req.kind, req.threshold)?;
    find_instrument(&state.db, "instrumentId", req.instrument_id).await?;
    let txn = state.db.begin().await?;
    let row = price_alerts::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        instrument_id: Set(req.instrument_id),
        kind: Set(req.kind),
        threshold: Set(req.threshold),
        active: Set(req.active.unwrap_or(true)),
        last_triggered_at: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    let dto = one_dto(&txn, account_id, row).await?;
    audit::Event::on(&ctx, "alert.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Edit, pause or resume an alert.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/alerts/{id}",
    operation_id = "updatePriceAlert",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Avviso"),
    ),
    request_body = UpdateAlert,
    responses(
        (status = 200, description = "Avviso aggiornato", body = AlertDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o avviso non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Tipo o soglia non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateAlert>,
) -> ApiResult<Json<AlertDto>> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find(&state.db, account_id, id).await?;
    let kind = req.kind.clone().unwrap_or_else(|| existing.kind.clone());
    one_of("kind", &kind, &KINDS)?;
    check_threshold(&kind, req.threshold.unwrap_or(existing.threshold))?;
    let mut am = existing.into_active_model();
    am.kind = Set(kind);
    if let Some(t) = req.threshold {
        am.threshold = Set(t);
    }
    if let Some(a) = req.active {
        am.active = Set(a);
    }
    let txn = state.db.begin().await?;
    let row = am.update(&txn).await?;
    let dto = one_dto(&txn, account_id, row).await?;
    audit::Event::on(&ctx, "alert.updated", Some(id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete an alert.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/alerts/{id}",
    operation_id = "deletePriceAlert",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Avviso"),
    ),
    responses(
        (status = 204, description = "Avviso eliminato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o avviso non trovati", body = crate::openapi::ErrorResponse),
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
    price_alerts::Entity::delete_by_id(existing.id).exec(&txn).await?;
    audit::Event::on(&ctx, "alert.deleted", Some(id))
        .before(serde_json::json!({ "instrumentId": existing.instrument_id, "kind": existing.kind, "threshold": existing.threshold }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::fires;
    use rust_decimal::dec;

    #[test]
    fn alert_conditions() {
        assert!(fires("below", dec!(100), Some(dec!(99))));
        assert!(!fires("below", dec!(100), Some(dec!(101))));
        assert!(fires("above", dec!(100), Some(dec!(100))));
        assert!(fires("weight", dec!(5), Some(dec!(6.2))));
        assert!(!fires("above", dec!(100), None));
    }
}
