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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformDto {
    pub id: Uuid,
    pub slug: String,
    pub name: String,
    pub kind: String,
    pub integration_methods: Vec<String>,
    pub initials: String,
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteDto {
    pub price: Decimal,
    pub change_pct_day: Decimal,
    pub as_of: DateTime<FixedOffset>,
}

impl From<quotes::Model> for QuoteDto {
    fn from(q: quotes::Model) -> Self {
        Self {
            price: q.price,
            change_pct_day: q.change_pct_day,
            as_of: q.as_of,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstrumentDto {
    pub id: Uuid,
    pub name: String,
    pub isin: Option<String>,
    pub ticker: String,
    pub kind: String,
    pub currency: String,
    pub ter_pct: Option<Decimal>,
    pub distribution: Option<String>,
    pub default_category: Option<String>,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceBarDto {
    pub day: NaiveDate,
    pub close: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceSeriesDto {
    pub instrument_id: Uuid,
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub bars: Vec<PriceBarDto>,
}

#[derive(Debug, Deserialize)]
pub struct PlatformQuery {
    pub kind: Option<String>,
    pub q: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct InstrumentQuery {
    pub q: Option<String>,
    pub kind: Option<String>,
    pub limit: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub struct PriceQuery {
    pub from: Option<NaiveDate>,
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
pub async fn quotes_for(
    db: &impl ConnectionTrait,
    ids: Vec<Uuid>,
) -> ApiResult<HashMap<Uuid, quotes::Model>> {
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

async fn list_platforms(
    State(state): State<AppState>,
    _user: AuthUser,
    Query(query): Query<PlatformQuery>,
) -> ApiResult<Json<Vec<PlatformDto>>> {
    let mut select = platforms::Entity::find().order_by_asc(platforms::Column::Name);
    if let Some(kind) = query.kind.as_deref().filter(|k| !k.is_empty()) {
        if !PLATFORM_KINDS.contains(&kind) {
            return Err(ApiError::BadRequest(format!(
                "unknown platform kind `{kind}`"
            )));
        }
        select = select.filter(platforms::Column::Kind.eq(kind));
    }
    if let Some(q) = query.q.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        let pattern = format!("%{}%", like_escape(&q.to_lowercase()));
        select = select
            .filter(Expr::expr(Func::lower(Expr::col(platforms::Column::Name))).like(pattern));
    }
    let rows = select.all(&state.db).await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

async fn search_instruments(
    State(state): State<AppState>,
    _user: AuthUser,
    Query(query): Query<InstrumentQuery>,
) -> ApiResult<Json<Vec<InstrumentDto>>> {
    let limit = query.limit.unwrap_or(25).clamp(1, 100);
    let mut select = instruments::Entity::find()
        .order_by_asc(instruments::Column::Name)
        .limit(limit);
    if let Some(kind) = query.kind.as_deref().filter(|k| !k.is_empty()) {
        if !INSTRUMENT_KINDS.contains(&kind) {
            return Err(ApiError::BadRequest(format!(
                "unknown instrument kind `{kind}`"
            )));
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

async fn get_instrument(
    State(state): State<AppState>,
    _user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<InstrumentDto>> {
    let instrument = instruments::Entity::find_by_id(id)
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("instrument"))?;
    let quote = quotes::Entity::find_by_id(id).one(&state.db).await?;
    Ok(Json(InstrumentDto::new(instrument, quote)))
}

async fn list_prices(
    State(state): State<AppState>,
    _user: AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<PriceQuery>,
) -> ApiResult<Json<PriceSeriesDto>> {
    instruments::Entity::find_by_id(id)
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("instrument"))?;
    let to = query.to.unwrap_or_else(|| Utc::now().date_naive());
    let from = query.from.unwrap_or_else(|| to - Months::new(12));
    if from > to {
        return Err(ApiError::BadRequest("`from` must not be after `to`".into()));
    }
    let bars = price_bars::Entity::find()
        .filter(price_bars::Column::InstrumentId.eq(id))
        .filter(price_bars::Column::Day.between(from, to))
        .order_by_asc(price_bars::Column::Day)
        .all(&state.db)
        .await?
        .into_iter()
        .map(|b| PriceBarDto {
            day: b.day,
            close: b.close,
        })
        .collect();
    Ok(Json(PriceSeriesDto {
        instrument_id: id,
        from,
        to,
        bars,
    }))
}

#[cfg(test)]
mod tests {
    use super::like_escape;

    #[test]
    fn like_patterns_are_escaped() {
        assert_eq!(like_escape("50%_a\\b"), "50\\%\\_a\\\\b");
    }
}
