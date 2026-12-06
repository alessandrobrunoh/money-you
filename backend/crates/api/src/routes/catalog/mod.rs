//! Platforms and instruments with prices (global, read-only for users).
//!
//! - `GET /platforms?kind=&q=`: banks, brokers, exchanges, wallets.
//! - `GET /instruments?q=&kind=&limit=`: every word of `q` must appear in the name, ticker or ISIN.
//! - `GET /instruments/{id}`: one instrument with its latest quote.
//! - `GET /instruments/{id}/prices?from=&to=`: daily closes (default: the last year).

use std::collections::HashMap;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
use chrono::{DateTime, FixedOffset, Months, NaiveDate, Utc};
use entity::{instruments, platforms, price_bars, quotes};
use rust_decimal::Decimal;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
    sea_query::{Expr, ExprTrait, Func},
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, OpenApi, ToSchema};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub const PLATFORM_KINDS: [&str; 6] = ["bank", "broker", "exchange", "wallet", "pension", "other"];
pub const INSTRUMENT_KINDS: [&str; 7] = ["etf", "etc", "stock", "crypto", "bond", "fund", "cash"];

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/platforms", get(list_platforms))
        .route("/instruments", get(search_instruments))
        .route("/instruments/{id}", get(get_instrument))
        .route("/instruments/{id}/prices", get(list_prices))
}

// ---------- DTOs ----------

/// A bank, broker, exchange, wallet or pension fund holdings can live on.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Platform)]
pub struct PlatformDto {
    pub id: Uuid,
    #[schema(example = "directa")]
    pub slug: String,
    #[schema(example = "Directa")]
    pub name: String,
    /// `bank`, `broker`, `exchange`, `wallet`, `pension`, `other`.
    #[schema(example = "broker")]
    pub kind: String,
    /// How a connection can be made: `api_key`, `psd2`, `csv`, `screenshot_ai`, `manual`, `wallet`.
    #[schema(example = json!(["csv", "manual"]))]
    pub integration_methods: Vec<String>,
    #[schema(example = "DI")]
    pub initials: String,
    /// Theme color token for the platform badge.
    #[schema(example = "primary")]
    pub color: String,
}

impl From<platforms::Model> for PlatformDto {
    fn from(p: platforms::Model) -> Self {
        Self {
            id: p.id,
            slug: p.slug,
            name: p.name,
            kind: p.kind,
            integration_methods: p.integration_methods,
            initials: p.initials,
            color: p.color,
        }
    }
}

/// Latest price of an instrument.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = InstrumentQuote)]
pub struct QuoteDto {
    /// EUR.
    #[schema(example = 112.34)]
    pub price: Decimal,
    /// Change since the previous close, in percent.
    #[schema(example = 0.42)]
    pub change_pct_day: Decimal,
    pub as_of: DateTime<FixedOffset>,
}

impl From<quotes::Model> for QuoteDto {
    fn from(q: quotes::Model) -> Self {
        Self { price: q.price, change_pct_day: q.change_pct_day, as_of: q.as_of }
    }
}

/// A security of the catalog, with its latest quote when one is known.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Instrument)]
pub struct InstrumentDto {
    pub id: Uuid,
    #[schema(example = "Vanguard FTSE All-World UCITS ETF (Acc)")]
    pub name: String,
    #[schema(example = "IE00BK5BQT80")]
    pub isin: Option<String>,
    #[schema(example = "VWCE")]
    pub ticker: String,
    /// `etf`, `etc`, `stock`, `crypto`, `bond`, `fund`, `cash`.
    #[schema(example = "etf")]
    pub kind: String,
    #[schema(example = "EUR")]
    pub currency: String,
    /// Total expense ratio, in percent.
    #[schema(example = 0.22)]
    pub ter_pct: Option<Decimal>,
    /// `acc` (accumulating) or `dist` (distributing).
    #[schema(example = "acc")]
    pub distribution: Option<String>,
    /// Key of the asset category a new holding goes to by default.
    #[schema(example = "etf-core")]
    pub default_category: Option<String>,
    /// `standard`, `government_bond`, `crypto`.
    #[schema(example = "standard")]
    pub tax_regime: String,
    pub quote: Option<QuoteDto>,
}

impl InstrumentDto {
    pub fn new(i: instruments::Model, quote: Option<quotes::Model>) -> Self {
        Self {
            id: i.id,
            name: i.name,
            isin: i.isin,
            ticker: i.ticker,
            kind: i.kind,
            currency: i.currency,
            ter_pct: i.ter_pct,
            distribution: i.distribution,
            default_category: i.default_category,
            tax_regime: i.tax_regime,
            quote: quote.map(Into::into),
        }
    }
}

/// Daily close in EUR.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PriceBar)]
pub struct PriceBarDto {
    pub day: NaiveDate,
    #[schema(example = 112.34)]
    pub close: Decimal,
}

/// Daily closes of an instrument between `from` and `to` (both included), oldest first.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PriceSeries)]
pub struct PriceSeriesDto {
    pub instrument_id: Uuid,
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub bars: Vec<PriceBarDto>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PlatformQuery {
    /// `bank`, `broker`, `exchange`, `wallet`, `pension`, `other`.
    #[param(example = "broker")]
    pub kind: Option<String>,
    /// Part of the name, case-insensitive.
    pub q: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct InstrumentQuery {
    /// Every word must appear in the name, ticker or ISIN (case-insensitive, at most 8 words).
    #[param(example = "vanguard all world")]
    pub q: Option<String>,
    /// `etf`, `etc`, `stock`, `crypto`, `bond`, `fund`, `cash`.
    pub kind: Option<String>,
    /// 1–100, default 25.
    #[param(minimum = 1, maximum = 100)]
    pub limit: Option<u64>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PriceQuery {
    /// Defaults to one year before `to`.
    pub from: Option<NaiveDate>,
    /// Defaults to today.
    pub to: Option<NaiveDate>,
}

// ---------- helpers shared with the portfolio module ----------

/// Escape `%`, `_` and `\` for a `LIKE` pattern.
fn like_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Latest quotes for a set of instruments.
pub async fn quotes_for(db: &impl ConnectionTrait, ids: Vec<Uuid>) -> ApiResult<HashMap<Uuid, quotes::Model>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    Ok(quotes::Entity::find()
        .filter(quotes::Column::InstrumentId.is_in(ids))
        .all(db)
        .await?
        .into_iter()
        .map(|q| (q.instrument_id, q))
        .collect())
}

// ---------- handlers ----------

/// Catalog platforms by name, optionally filtered by kind and name.
#[utoipa::path(
    get,
    path = "/platforms",
    operation_id = "listPlatforms",
    tag = "catalog",
    security(("bearer" = [])),
    params(PlatformQuery),
    responses(
        (status = 200, description = "Piattaforme", body = Vec<PlatformDto>),
        (status = 400, description = "Tipo di piattaforma non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
async fn list_platforms(
    State(state): State<AppState>,
    _user: AuthUser,
    Query(query): Query<PlatformQuery>,
) -> ApiResult<Json<Vec<PlatformDto>>> {
    let mut select = platforms::Entity::find().order_by_asc(platforms::Column::Name);
    if let Some(kind) = query.kind.as_deref().filter(|k| !k.is_empty()) {
        if !PLATFORM_KINDS.contains(&kind) {
            return Err(ApiError::BadRequest(format!("Tipo di piattaforma «{kind}» non valido")));
        }
        select = select.filter(platforms::Column::Kind.eq(kind));
    }
    if let Some(q) = query.q.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        let pattern = format!("%{}%", like_escape(&q.to_lowercase()));
        select = select.filter(Expr::expr(Func::lower(Expr::col(platforms::Column::Name))).like(pattern));
    }
    let rows = select.all(&state.db).await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Search the instrument catalog by name, ticker or ISIN, with the latest quotes.
#[utoipa::path(
    get,
    path = "/instruments",
    operation_id = "searchInstruments",
    tag = "catalog",
    security(("bearer" = [])),
    params(InstrumentQuery),
    responses(
        (status = 200, description = "Strumenti trovati, in ordine di nome", body = Vec<InstrumentDto>),
        (status = 400, description = "Tipo di strumento non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
async fn search_instruments(
    State(state): State<AppState>,
    _user: AuthUser,
    Query(query): Query<InstrumentQuery>,
) -> ApiResult<Json<Vec<InstrumentDto>>> {
    let limit = query.limit.unwrap_or(25).clamp(1, 100);
    let mut select = instruments::Entity::find().order_by_asc(instruments::Column::Name).limit(limit);
    if let Some(kind) = query.kind.as_deref().filter(|k| !k.is_empty()) {
        if !INSTRUMENT_KINDS.contains(&kind) {
            return Err(ApiError::BadRequest(format!("Tipo di strumento «{kind}» non valido")));
        }
        select = select.filter(instruments::Column::Kind.eq(kind));
    }
    if let Some(q) = query.q.as_deref() {
        for word in q.split_whitespace().take(8) {
            let pattern = format!("%{}%", like_escape(&word.to_lowercase()));
            let lower = |c: instruments::Column| Expr::expr(Func::lower(Expr::col(c)));
            select = select.filter(
                Condition::any()
                    .add(lower(instruments::Column::Name).like(pattern.clone()))
                    .add(lower(instruments::Column::Ticker).like(pattern.clone()))
                    .add(lower(instruments::Column::Isin).like(pattern)),
            );
        }
    }
    let rows = select.all(&state.db).await?;
    let mut quotes = quotes_for(&state.db, rows.iter().map(|i| i.id).collect()).await?;
    Ok(Json(
        rows.into_iter()
            .map(|i| {
                let q = quotes.remove(&i.id);
                InstrumentDto::new(i, q)
            })
            .collect(),
    ))
}

/// One instrument with its latest quote.
#[utoipa::path(
    get,
    path = "/instruments/{id}",
    operation_id = "getInstrument",
    tag = "catalog",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Strumento")),
    responses(
        (status = 200, description = "Strumento", body = InstrumentDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Strumento non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn get_instrument(
    State(state): State<AppState>,
    _user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<InstrumentDto>> {
    let instrument =
        instruments::Entity::find_by_id(id).one(&state.db).await?.ok_or(ApiError::NotFound("instrument"))?;
    let quote = quotes::Entity::find_by_id(id).one(&state.db).await?;
    Ok(Json(InstrumentDto::new(instrument, quote)))
}

/// Daily closes of an instrument (default: the last year).
#[utoipa::path(
    get,
    path = "/instruments/{id}/prices",
    operation_id = "listInstrumentPrices",
    tag = "catalog",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Strumento"), PriceQuery),
    responses(
        (status = 200, description = "Prezzi di chiusura giornalieri", body = PriceSeriesDto),
        (status = 400, description = "Intervallo di date non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Strumento non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn list_prices(
    State(state): State<AppState>,
    _user: AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<PriceQuery>,
) -> ApiResult<Json<PriceSeriesDto>> {
    instruments::Entity::find_by_id(id).one(&state.db).await?.ok_or(ApiError::NotFound("instrument"))?;
    let to = query.to.unwrap_or_else(|| Utc::now().date_naive());
    let from = query.from.unwrap_or_else(|| to - Months::new(12));
    if from > to {
        return Err(ApiError::BadRequest("La data di inizio non può essere dopo quella di fine".into()));
    }
    let bars = price_bars::Entity::find()
        .filter(price_bars::Column::InstrumentId.eq(id))
        .filter(price_bars::Column::Day.between(from, to))
        .order_by_asc(price_bars::Column::Day)
        .all(&state.db)
        .await?
        .into_iter()
        .map(|b| PriceBarDto { day: b.day, close: b.close })
        .collect();
    Ok(Json(PriceSeriesDto { instrument_id: id, from, to, bars }))
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(list_platforms, search_instruments, get_instrument, list_prices),
        components(schemas(PlatformDto, QuoteDto, InstrumentDto, PriceBarDto, PriceSeriesDto))
    )]
    struct Doc;
    Doc::openapi()
}

#[cfg(test)]
mod tests {
    use super::like_escape;

    #[test]
    fn like_patterns_are_escaped() {
        assert_eq!(like_escape("50%_a\\b"), "50\\%\\_a\\\\b");
    }
}
