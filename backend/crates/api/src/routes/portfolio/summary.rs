//! Portfolio summary (Home 2.1/2.2, Posizioni 3.3), value history and daily snapshots.
//!
//! - day change of a quoted security: `value × chg / (100 + chg)`, from the quote's `change_pct_day`
//! - unrealized gain: `Σ (value − cost)` over securities, in percent of their cost
//! - snapshot `net_contributions`: cost basis of securities + value of cash and manual holdings, so the gap to the
//!   total is the market gain

use std::collections::{BTreeMap, HashMap};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
use chrono::{Datelike, Months, NaiveDate, Utc};
use chrono_tz::Europe::Rome;
use entity::{connections, platforms, portfolio_snapshots};
use rust_decimal::Decimal;
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, Set, sea_query::OnConflict,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{Access, ctx};
use crate::{
    auth::AuthUser,
    domain::valuation::{self, AccountValuation, Allocation, holding_cost, money, pct, share_pct},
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanRef {
    pub id: Uuid,
    pub name: String,
    pub number: i32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformSlice {
    /// `null` groups holdings without a platform.
    pub platform_id: Option<Uuid>,
    pub name: String,
    pub initials: Option<String>,
    pub color: Option<String>,
    pub value: Decimal,
    pub weight_pct: Decimal,
    pub holdings: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub holdings: usize,
    pub platforms: usize,
    pub connections: u64,
    pub categories_off_target: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryDto {
    pub total: Decimal,
    pub cost_basis: Decimal,
    pub unrealized_gain: Decimal,
    pub unrealized_gain_pct: Decimal,
    pub day_change: Decimal,
    pub day_change_pct: Decimal,
    pub adherence_pct: Option<Decimal>,
    pub active_plan: Option<PlanRef>,
    pub allocation: Allocation,
    pub platforms: Vec<PlatformSlice>,
    pub counts: Counts,
    /// Oldest quote used (how fresh the valuation is).
    pub prices_as_of: Option<chrono::DateTime<chrono::FixedOffset>>,
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    /// `1m`, `3m`, `ytd` (from 1 January, Europe/Rome), `1y` or `all` (default `1y`).
    pub range: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub day: NaiveDate,
    pub total_value: Decimal,
    pub net_contributions: Decimal,
    /// `true` for today's point computed from live prices.
    pub live: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryDto {
    pub range: String,
    pub points: Vec<HistoryPoint>,
    pub start_value: Decimal,
    pub end_value: Decimal,
    /// `end − start`.
    pub change: Decimal,
    pub change_pct: Decimal,
    /// Change net of new contributions: `(end − start) − (contrib_end − contrib_start)`.
    pub gain: Decimal,
    /// Simple period return: `gain / start × 100`.
    pub return_pct: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotDto {
    pub day: NaiveDate,
    pub total_value: Decimal,
    pub net_contributions: Decimal,
    pub by_category: serde_json::Value,
}

// ---------- computations ----------

struct Totals {
    cost_basis: Decimal,
    unrealized_gain: Decimal,
    day_change: Decimal,
    net_contributions: Decimal,
}

fn totals(v: &AccountValuation) -> Totals {
    let mut t = Totals {
        cost_basis: Decimal::ZERO,
        unrealized_gain: Decimal::ZERO,
        day_change: Decimal::ZERO,
        net_contributions: Decimal::ZERO,
    };
    for (h, value) in &v.holdings {
        match holding_cost(h) {
            Some(cost) => {
                t.cost_basis += cost;
                t.unrealized_gain += *value - cost;
                t.net_contributions += cost;
            }
            None => t.net_contributions += *value,
        }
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

fn period(points: &[HistoryPoint]) -> (Decimal, Decimal, Decimal, Decimal, Decimal, Decimal) {
    let (Some(first), Some(last)) = (points.first(), points.last()) else {
        return Default::default();
    };
    let change = last.total_value - first.total_value;
    let gain = change - (last.net_contributions - first.net_contributions);
    (
        first.total_value,
        last.total_value,
        money(change),
        pct(share_pct(change, first.total_value)),
        money(gain),
        pct(share_pct(gain, first.total_value)),
    )
}

// ---------- handlers ----------

async fn summary(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<SummaryDto>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let db = &state.db;
    let v = valuation::load(db, account_id).await?;
    let t = totals(&v);
    let total = v.total();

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
        active_plan: v.active_plan.as_ref().map(|p| PlanRef { id: p.id, name: p.name.clone(), number: p.number }),
        platforms: slices,
        counts,
        prices_as_of,
        allocation: v.allocation,
    }))
}

async fn history(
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
    let t = totals(&v);
    points.push(HistoryPoint {
        day: today,
        total_value: v.total(),
        net_contributions: money(t.net_contributions),
        live: true,
    });
    let (start_value, end_value, change, change_pct, gain, return_pct) = period(&points);
    Ok(Json(HistoryDto { range, points, start_value, end_value, change, change_pct, gain, return_pct }))
}

/// Upsert today's snapshot. Meant for a daily scheduler; calling it twice a day keeps the latest values.
pub async fn snapshot(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<SnapshotDto> {
    let v = valuation::load(db, account_id).await?;
    let t = totals(&v);
    let dto = SnapshotDto {
        day: Utc::now().date_naive(),
        total_value: v.total(),
        net_contributions: money(t.net_contributions),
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

async fn take_snapshot(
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
        let (start, end, change, change_pct, gain, return_pct) = period(&points);
        assert_eq!((start, end), (dec!(10000), dec!(11500)));
        assert_eq!(change, dec!(1500));
        assert_eq!(change_pct, dec!(15));
        // 1500 − 1000 of new money = 500 → 5%
        assert_eq!(gain, dec!(500));
        assert_eq!(return_pct, dec!(5));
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
