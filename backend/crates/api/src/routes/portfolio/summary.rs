//! Portfolio summary (Home 2.1/2.2, Posizioni 3.3), value history and daily snapshots.
//!
//! - day change of a quoted security: `value × chg / (100 + chg)`, from the quote's `change_pct_day`
//! - unrealized gain: `Σ (value − cost)` over securities, in percent of their cost
//! - `net_contributions` (live point and snapshots): cost basis of securities + value of cash and manual holdings +
//!   deposit balances without their interest, so the gap to the total is the market gain (`domain::performance`)
//! - `month` and the history's change/gain come from `domain::performance::between`, the one definition

use std::collections::{BTreeMap, HashMap};

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    routing::{get, post},
};
use chrono::{Datelike, Months, NaiveDate, Utc};
use chrono_tz::Europe::Rome;
use entity::{connections, platforms, portfolio_snapshots, transactions};
use rust_decimal::Decimal;
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, Set, sea_query::OnConflict,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{Access, ctx};
use crate::{
    auth::AuthUser,
    domain::{
        performance::{self, Performance, ValuePoint},
        valuation::{self, AccountValuation, Allocation, holding_cost, money, pct, share_pct},
    },
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/portfolio", get(summary))
        .route("/accounts/{account_id}/portfolio/history", get(history))
        .route("/accounts/{account_id}/portfolio/snapshots", post(take_snapshot))
}

// ---------- DTOs ----------

/// The account's active plan, which allocation targets come from.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioPlanRef)]
pub struct PlanRef {
    pub id: Uuid,
    pub name: String,
    pub number: i32,
}

/// Value held on one platform.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioPlatformSlice)]
pub struct PlatformSlice {
    /// `null` groups holdings without a platform.
    pub platform_id: Option<Uuid>,
    #[schema(example = "Directa")]
    pub name: String,
    pub initials: Option<String>,
    pub color: Option<String>,
    pub value: Decimal,
    pub weight_pct: Decimal,
    pub holdings: usize,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioCounts)]
pub struct Counts {
    /// Open holdings.
    pub holdings: usize,
    pub platforms: usize,
    /// Connections that are not disconnected.
    pub connections: u64,
    pub categories_off_target: usize,
}

/// Live value of the account: totals, gains, day change, allocation against the active plan, platforms.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioSummary)]
pub struct SummaryDto {
    /// EUR.
    #[schema(example = 48250.4)]
    pub total: Decimal,
    /// Cost of the open securities.
    pub cost_basis: Decimal,
    pub unrealized_gain: Decimal,
    pub unrealized_gain_pct: Decimal,
    pub day_change: Decimal,
    pub day_change_pct: Decimal,
    /// 0–100; `null` without an active plan. Same value as `allocation.adherencePct`.
    pub adherence_pct: Option<Decimal>,
    /// "Questo mese": from the previous month's close (latest snapshot on or before its last day) to now.
    /// `change` includes new money, `gain` is the market only. `null` before the first month close.
    pub month: Option<Performance>,
    /// Net contributions of the live point (see `PortfolioPeriod`): what `month.contributions` and the history's
    /// gain are measured against.
    pub net_contributions: Decimal,
    pub active_plan: Option<PlanRef>,
    pub allocation: Allocation,
    /// By value, largest first.
    pub platforms: Vec<PlatformSlice>,
    pub counts: Counts,
    /// Oldest quote used (how fresh the valuation is).
    pub prices_as_of: Option<chrono::DateTime<chrono::FixedOffset>>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct HistoryQuery {
    /// `1m`, `3m`, `ytd` (from 1 January, Europe/Rome), `1y` or `all` (default `1y`).
    #[param(example = "ytd")]
    pub range: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioHistoryPoint)]
pub struct HistoryPoint {
    pub day: NaiveDate,
    pub total_value: Decimal,
    pub net_contributions: Decimal,
    /// `true` for today's point computed from live prices.
    pub live: bool,
}

/// Daily values over a range (snapshots, then today's live point) and the period's change and return.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioHistory)]
pub struct HistoryDto {
    #[schema(example = "1y")]
    pub range: String,
    pub points: Vec<HistoryPoint>,
    pub start_value: Decimal,
    pub end_value: Decimal,
    /// `end − start`, new money included.
    pub change: Decimal,
    pub change_pct: Decimal,
    /// Net new money of the period: `contrib_end − contrib_start`.
    pub contributions: Decimal,
    /// Market only: `change − contributions`.
    pub gain: Decimal,
    /// Simple period return: `gain / start × 100` (a share of the starting value, not of the money paid in).
    pub return_pct: Decimal,
}

/// The day's stored value of the account.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioSnapshot)]
pub struct SnapshotDto {
    pub day: NaiveDate,
    pub total_value: Decimal,
    /// Cost of securities + value of cash and manual holdings.
    pub net_contributions: Decimal,
    /// Value per category key.
    #[schema(value_type = Object, example = json!({ "etf-core": 30000, "liquidita": 5000 }))]
    pub by_category: serde_json::Value,
}

// ---------- computations ----------

struct Totals {
    cost_basis: Decimal,
    unrealized_gain: Decimal,
    day_change: Decimal,
    net_contributions: Decimal,
}

/// Money paid into each open deposit (`performance::deposit_contributions`), so its interest counts as return.
async fn deposits_paid_in(db: &impl ConnectionTrait, v: &AccountValuation) -> ApiResult<HashMap<Uuid, Decimal>> {
    let ids: Vec<Uuid> = v.holdings.iter().filter(|(h, _)| h.kind == "deposit").map(|(h, _)| h.id).collect();
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = transactions::Entity::find().filter(transactions::Column::HoldingId.is_in(ids)).all(db).await?;
    let mut by_holding: HashMap<Uuid, Vec<transactions::Model>> = HashMap::new();
    for t in rows {
        by_holding.entry(t.holding_id).or_default().push(t);
    }
    let mut out = HashMap::new();
    for (id, txs) in by_holding {
        let lines = super::transactions::effective(&txs)
            .into_iter()
            .map(super::transactions::line)
            .collect::<ApiResult<Vec<_>>>()?;
        if let Some(paid) = performance::deposit_contributions(&lines) {
            out.insert(id, paid);
        }
    }
    Ok(out)
}

/// Live totals. `paid_in` comes from [`deposits_paid_in`].
fn totals(v: &AccountValuation, paid_in: &HashMap<Uuid, Decimal>) -> Totals {
    let mut t = Totals {
        cost_basis: Decimal::ZERO,
        unrealized_gain: Decimal::ZERO,
        day_change: Decimal::ZERO,
        net_contributions: Decimal::ZERO,
    };
    for (h, value) in &v.holdings {
        let cost = holding_cost(h);
        if let Some(cost) = cost {
            t.cost_basis += cost;
            t.unrealized_gain += *value - cost;
        }
        t.net_contributions += performance::net_contribution(&h.kind, cost, *value, paid_in.get(&h.id).copied());
        if let Some(q) = h.instrument_id.and_then(|i| v.prices.get(&i)) {
            let denom = Decimal::ONE_HUNDRED + q.change_pct_day;
            if !denom.is_zero() {
                t.day_change += *value * q.change_pct_day / denom;
            }
        }
    }
    t
}

fn by_category_json(v: &AccountValuation) -> serde_json::Value {
    let map: BTreeMap<String, Decimal> = v.allocation.categories.iter().map(|c| (c.key.clone(), c.value)).collect();
    serde_json::to_value(map).unwrap_or_default()
}

/// History window start for a range key; `today` is the local (Europe/Rome) date, so `ytd` starts on the 1 January
/// the family sees.
fn range_start(range: &str, today: NaiveDate) -> ApiResult<Option<NaiveDate>> {
    Ok(match range {
        "1m" => Some(today - Months::new(1)),
        "3m" => Some(today - Months::new(3)),
        "ytd" => NaiveDate::from_ymd_opt(today.year(), 1, 1),
        "1y" => Some(today - Months::new(12)),
        "all" => None,
        other => {
            return Err(ApiError::BadRequest(format!("Intervallo «{other}» non valido: usa 1m, 3m, ytd, 1y o all")));
        }
    })
}

impl From<&HistoryPoint> for ValuePoint {
    fn from(p: &HistoryPoint) -> Self {
        ValuePoint { day: p.day, total_value: p.total_value, net_contributions: p.net_contributions }
    }
}

/// The live point of an account: today's value and net contributions.
async fn live_point(
    db: &impl ConnectionTrait,
    v: &AccountValuation,
    today: NaiveDate,
) -> ApiResult<(HistoryPoint, Totals)> {
    let t = totals(v, &deposits_paid_in(db, v).await?);
    let point =
        HistoryPoint { day: today, total_value: v.total(), net_contributions: money(t.net_contributions), live: true };
    Ok((point, t))
}

fn period(points: &[HistoryPoint]) -> Option<Performance> {
    Some(performance::between(points.first()?.into(), points.last()?.into()))
}

// ---------- handlers ----------

/// "This month" of an account: from its month-close snapshot to the live point (`performance::month_to_date`).
pub async fn month_to_date(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    live: &HistoryPoint,
) -> ApiResult<Option<Performance>> {
    let base = close_on_or_before(db, account_id, performance::previous_month_end(live.day)).await?;
    Ok(performance::month_to_date(base.as_slice(), live.into()))
}

/// The latest snapshot of an account on or before `day`.
async fn close_on_or_before(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    day: NaiveDate,
) -> ApiResult<Option<ValuePoint>> {
    Ok(portfolio_snapshots::Entity::find()
        .filter(portfolio_snapshots::Column::AccountId.eq(account_id))
        .filter(portfolio_snapshots::Column::Day.lte(day))
        .order_by_desc(portfolio_snapshots::Column::Day)
        .one(db)
        .await?
        .map(|s| ValuePoint { day: s.day, total_value: s.total_value, net_contributions: s.net_contributions }))
}

/// Market return (`Performance::return_pct`, new money left out) of the morning report: since yesterday's close
/// (latest snapshot on or before yesterday) and since last week's close (on or before the previous Sunday), both to
/// the live point. `None` when there is no snapshot that old.
pub async fn day_and_week_returns(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    v: &AccountValuation,
) -> ApiResult<(Option<Decimal>, Option<Decimal>)> {
    let today = Utc::now().with_timezone(&Rome).date_naive();
    let (live, _) = live_point(db, v, today).await?;
    let yesterday = close_on_or_before(db, account_id, today.pred_opt().unwrap_or(today)).await?;
    let week = close_on_or_before(db, account_id, performance::previous_week_end(today)).await?;
    let ret = |base: Option<ValuePoint>| base.map(|b| performance::between(b, (&live).into()).return_pct);
    Ok((ret(yesterday), ret(week)))
}

/// Live summary of the portfolio (Home, Posizioni).
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/portfolio",
    operation_id = "getPortfolioSummary",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Riepilogo del portafoglio", body = SummaryDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn summary(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<SummaryDto>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let db = &state.db;
    let v = valuation::load(db, account_id).await?;
    let (live, t) = live_point(db, &v, Utc::now().with_timezone(&Rome).date_naive()).await?;
    let total = v.total();
    let month = month_to_date(db, account_id, &live).await?;

    let platform_ids: Vec<Uuid> = v.holdings.iter().filter_map(|(h, _)| h.platform_id).collect();
    let platform_rows: HashMap<Uuid, platforms::Model> = if platform_ids.is_empty() {
        HashMap::new()
    } else {
        platforms::Entity::find()
            .filter(platforms::Column::Id.is_in(platform_ids))
            .all(db)
            .await?
            .into_iter()
            .map(|p| (p.id, p))
            .collect()
    };
    let mut groups: HashMap<Option<Uuid>, (Decimal, usize)> = HashMap::new();
    for (h, value) in &v.holdings {
        let g = groups.entry(h.platform_id).or_default();
        g.0 += *value;
        g.1 += 1;
    }
    let mut slices: Vec<PlatformSlice> = groups
        .into_iter()
        .map(|(id, (value, count))| {
            let p = id.and_then(|id| platform_rows.get(&id));
            PlatformSlice {
                platform_id: id,
                name: p.map_or_else(|| "Altro".to_owned(), |p| p.name.clone()),
                initials: p.map(|p| p.initials.clone()),
                color: p.map(|p| p.color.clone()),
                value: money(value),
                weight_pct: pct(share_pct(value, total)),
                holdings: count,
            }
        })
        .collect();
    slices.sort_by(|a, b| b.value.cmp(&a.value).then_with(|| a.name.cmp(&b.name)));

    let connections = connections::Entity::find()
        .filter(connections::Column::AccountId.eq(account_id))
        .filter(connections::Column::Status.ne("disconnected"))
        .count(db)
        .await?;
    let counts = Counts {
        holdings: v.holdings.len(),
        platforms: slices.iter().filter(|s| s.platform_id.is_some()).count(),
        connections,
        categories_off_target: v.allocation.categories.iter().filter(|c| c.off_target).count(),
    };
    let prices_as_of =
        v.holdings.iter().filter_map(|(h, _)| h.instrument_id.and_then(|i| v.prices.get(&i))).map(|q| q.as_of).min();

    Ok(Json(SummaryDto {
        total,
        cost_basis: money(t.cost_basis),
        unrealized_gain: money(t.unrealized_gain),
        unrealized_gain_pct: pct(share_pct(t.unrealized_gain, t.cost_basis)),
        day_change: money(t.day_change),
        day_change_pct: pct(share_pct(t.day_change, total - t.day_change)),
        adherence_pct: v.allocation.adherence_pct,
        month,
        net_contributions: live.net_contributions,
        active_plan: v.active_plan.as_ref().map(|p| PlanRef { id: p.id, name: p.name.clone(), number: p.number }),
        platforms: slices,
        counts,
        prices_as_of,
        allocation: v.allocation,
    }))
}

/// Value history of the portfolio over a range, ending with today's live value.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/portfolio/history",
    operation_id = "getPortfolioHistory",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), HistoryQuery),
    responses(
        (status = 200, description = "Andamento del portafoglio", body = HistoryDto),
        (status = 400, description = "Intervallo non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn history(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<HistoryQuery>,
) -> ApiResult<Json<HistoryDto>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let range = q.range.unwrap_or_else(|| "1y".into());
    let today = Utc::now().date_naive();
    let start = range_start(&range, Utc::now().with_timezone(&Rome).date_naive())?;
    let mut select = portfolio_snapshots::Entity::find()
        .filter(portfolio_snapshots::Column::AccountId.eq(account_id))
        .filter(portfolio_snapshots::Column::Day.lt(today))
        .order_by_asc(portfolio_snapshots::Column::Day);
    if let Some(start) = start {
        select = select.filter(portfolio_snapshots::Column::Day.gte(start));
    }
    let mut points: Vec<HistoryPoint> = select
        .all(&state.db)
        .await?
        .into_iter()
        .map(|s| HistoryPoint {
            day: s.day,
            total_value: money(s.total_value),
            net_contributions: money(s.net_contributions),
            live: false,
        })
        .collect();
    let v = valuation::load(&state.db, account_id).await?;
    let (live, _) = live_point(&state.db, &v, today).await?;
    points.push(live);
    // Never empty: the live point was just pushed.
    let p = period(&points).ok_or_else(|| anyhow::anyhow!("history without points"))?;
    Ok(Json(HistoryDto {
        range,
        points,
        start_value: p.start_value,
        end_value: p.end_value,
        change: p.change,
        change_pct: p.change_pct,
        contributions: p.contributions,
        gain: p.gain,
        return_pct: p.return_pct,
    }))
}

/// Upsert today's snapshot. Meant for a daily scheduler; calling it twice a day keeps the latest values.
pub async fn snapshot(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<SnapshotDto> {
    let v = valuation::load(db, account_id).await?;
    let (live, _) = live_point(db, &v, Utc::now().date_naive()).await?;
    let dto = SnapshotDto {
        day: live.day,
        total_value: live.total_value,
        net_contributions: live.net_contributions,
        by_category: by_category_json(&v),
    };
    portfolio_snapshots::Entity::insert(portfolio_snapshots::ActiveModel {
        account_id: Set(account_id),
        day: Set(dto.day),
        total_value: Set(dto.total_value),
        net_contributions: Set(dto.net_contributions),
        by_category: Set(dto.by_category.clone()),
    })
    .on_conflict(
        OnConflict::columns([portfolio_snapshots::Column::AccountId, portfolio_snapshots::Column::Day])
            .update_columns([
                portfolio_snapshots::Column::TotalValue,
                portfolio_snapshots::Column::NetContributions,
                portfolio_snapshots::Column::ByCategory,
            ])
            .to_owned(),
    )
    .exec_without_returning(db)
    .await?;
    Ok(dto)
}

/// Store today's snapshot of the portfolio; a second call on the same day overwrites it.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/portfolio/snapshots",
    operation_id = "takePortfolioSnapshot",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Istantanea di oggi salvata", body = SnapshotDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn take_snapshot(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<SnapshotDto>> {
    ctx(&state, &user, account_id, Access::Write).await?;
    Ok(Json(snapshot(&state.db, account_id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn point(day: u32, total: Decimal, contrib: Decimal) -> HistoryPoint {
        HistoryPoint {
            day: NaiveDate::from_ymd_opt(2026, 1, day).unwrap(),
            total_value: total,
            net_contributions: contrib,
            live: false,
        }
    }

    #[test]
    fn period_return_excludes_new_contributions() {
        let points = [point(1, dec!(10000), dec!(9000)), point(31, dec!(11500), dec!(10000))];
        let p = period(&points).unwrap();
        assert_eq!((p.start_value, p.end_value), (dec!(10000), dec!(11500)));
        assert_eq!(p.change, dec!(1500));
        assert_eq!(p.change_pct, dec!(15));
        // 1500 − 1000 of new money = 500 → 5%
        assert_eq!(p.contributions, dec!(1000));
        assert_eq!(p.gain, dec!(500));
        assert_eq!(p.return_pct, dec!(5));
        assert!(period(&[]).is_none());
    }

    #[test]
    fn ranges() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();
        assert_eq!(range_start("3m", today).unwrap(), NaiveDate::from_ymd_opt(2026, 9, 6));
        assert_eq!(range_start("all", today).unwrap(), None);
        assert!(range_start("5y", today).is_err());
        assert_eq!(range_start("ytd", today).unwrap(), NaiveDate::from_ymd_opt(2026, 1, 1));
        assert_eq!(
            range_start("ytd", NaiveDate::from_ymd_opt(2027, 1, 1).unwrap()).unwrap(),
            NaiveDate::from_ymd_opt(2027, 1, 1)
        );
    }
}
