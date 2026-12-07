//! Valuation, allocation and plan adherence (docs/04-modello-dominio.md, "Valori derivati").
//!
//! - `value(holding) = quantity × price` (security) · `balance` (cash, deposit) · `manual_value` (manual)
//! - `total = Σ value`, `weight(category) = Σ value in category / total × 100`
//! - `deviation = weight − target` in percentage points; off target when `|deviation| ≥ tolerance`
//! - `adherence = clamp(100 − Σ |deviation|, 0, 100)`
//!
//! `deviationPts` is the difference of the one-decimal figures shown (`weightPct − targetPct`), so a screen that
//! recomputes it gets the same number. Adherence uses exact weights, rounded to one decimal at the end, so it can
//! differ from `100 − Σ |deviationPts|` by rounding (at most 0,05 per category). Every endpoint reads these from
//! `Allocation` or [`adherence_pct`]: summary, plan detail, rebalance, the agent's context, chat and reports.

use std::collections::HashMap;

use entity::{allocation_targets, asset_categories, holdings, plan_versions, quotes};
use rust_decimal::{Decimal, RoundingStrategy};
use sea_orm::{ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder};
use serde::Serialize;
use uuid::Uuid;

use crate::error::ApiResult;

const HUNDRED: Decimal = Decimal::ONE_HUNDRED;

/// Value of one holding in EUR. Securities without a quote fall back to their average price.
pub fn holding_value(h: &holdings::Model, price: Option<Decimal>) -> Decimal {
    let value = match h.kind.as_str() {
        "security" => h.quantity.unwrap_or_default() * price.or(h.avg_price).unwrap_or_default(),
        "cash" | "deposit" => h.balance.unwrap_or_default(),
        _ => h.manual_value.unwrap_or_default(),
    };
    money(value)
}

/// Cost basis of a holding (what was paid), when it is known.
pub fn holding_cost(h: &holdings::Model) -> Option<Decimal> {
    match h.kind.as_str() {
        "security" => Some(money(h.quantity? * h.avg_price?)),
        _ => None,
    }
}

/// Round to cents, half away from zero.
pub fn money(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
}

/// Round percentages to one decimal for display.
pub fn pct(v: Decimal) -> Decimal {
    v.round_dp_with_strategy(1, RoundingStrategy::MidpointAwayFromZero)
}

/// `part / whole × 100`, 0 when the whole is 0.
pub fn share_pct(part: Decimal, whole: Decimal) -> Decimal {
    if whole.is_zero() { Decimal::ZERO } else { part / whole * HUNDRED }
}

/// Plan adherence of `(value, target %)` pairs, as `allocate` computes it: `clamp(100 − Σ |weight − target|, 0, 100)`
/// on exact weights, rounded to one decimal. Used for hypothetical portfolios (after a rebalance or a contribution),
/// so a "before" always equals `Allocation.adherencePct`.
pub fn adherence_pct(values: &[(Decimal, Decimal)]) -> Decimal {
    let total: Decimal = values.iter().map(|(v, _)| *v).sum();
    let dev: Decimal = values.iter().map(|(v, t)| (share_pct(*v, total) - pct(*t)).abs()).sum();
    pct((HUNDRED - dev).clamp(Decimal::ZERO, HUNDRED))
}

/// One asset category: live value and weight, against the plan target when there is one.
#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CategoryAllocation {
    pub category_id: Uuid,
    pub key: String,
    pub label: String,
    pub color: String,
    /// What the category holds (`cash`, `equity`, `bond`, `thematic`, `crypto`, `trading`, `commodity`,
    /// `real_estate`, `other`): see `domain::category`.
    pub role: String,
    pub value: Decimal,
    pub weight_pct: Decimal,
    pub target_pct: Option<Decimal>,
    pub deviation_pts: Option<Decimal>,
    pub off_target: bool,
}

/// Allocation of an account by asset category, with plan adherence (0–100).
#[derive(Debug, Clone, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Allocation {
    pub total: Decimal,
    pub tolerance_pts: Decimal,
    /// `None` when there is no active plan to compare against.
    pub adherence_pct: Option<Decimal>,
    pub categories: Vec<CategoryAllocation>,
}

/// Pure allocation: values per category, optional targets, tolerance.
pub fn allocate(
    categories: &[asset_categories::Model],
    value_by_category: &HashMap<Uuid, Decimal>,
    targets: Option<&HashMap<Uuid, Decimal>>,
    tolerance_pts: Decimal,
) -> Allocation {
    let total: Decimal = value_by_category.values().copied().sum();
    let mut sum_abs_dev = Decimal::ZERO;
    let categories = categories
        .iter()
        .map(|c| {
            let value = value_by_category.get(&c.id).copied().unwrap_or_default();
            // The deviation shown is the difference of the shown figures, so `deviationPts = weightPct − targetPct`
            // holds exactly for anyone recomputing it. Adherence keeps full precision (`adherence_pct`).
            let exact = share_pct(value, total);
            let weight = pct(exact);
            let target = targets.map(|t| pct(t.get(&c.id).copied().unwrap_or_default()));
            let deviation = target.map(|t| weight - t);
            if let Some(t) = target {
                sum_abs_dev += (exact - t).abs();
            }
            CategoryAllocation {
                category_id: c.id,
                key: c.key.clone(),
                label: c.label.clone(),
                color: c.color.clone(),
                role: c.role.clone(),
                value: money(value),
                weight_pct: weight,
                target_pct: target,
                deviation_pts: deviation,
                off_target: deviation.is_some_and(|d| d.abs() >= tolerance_pts),
            }
        })
        .collect();
    let adherence = targets.map(|_| pct((HUNDRED - sum_abs_dev).clamp(Decimal::ZERO, HUNDRED)));
    Allocation { total: money(total), tolerance_pts, adherence_pct: adherence, categories }
}

/// Everything the portfolio screens need about one account, computed from live rows.
#[derive(Debug, Clone)]
pub struct AccountValuation {
    pub categories: Vec<asset_categories::Model>,
    /// Open holdings with their current value.
    pub holdings: Vec<(holdings::Model, Decimal)>,
    pub prices: HashMap<Uuid, quotes::Model>,
    pub active_plan: Option<plan_versions::Model>,
    pub targets: HashMap<Uuid, Decimal>,
    pub allocation: Allocation,
}

impl AccountValuation {
    pub fn total(&self) -> Decimal {
        self.allocation.total
    }
}

/// Load categories, open holdings, quotes and the active plan's targets, then allocate.
pub async fn load(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<AccountValuation> {
    let categories = asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .order_by_asc(asset_categories::Column::Sort)
        .all(db)
        .await?;
    let open = holdings::Entity::find()
        .filter(holdings::Column::AccountId.eq(account_id))
        .filter(holdings::Column::ClosedAt.is_null())
        .order_by_asc(holdings::Column::CreatedAt)
        .all(db)
        .await?;
    let instrument_ids: Vec<Uuid> = open.iter().filter_map(|h| h.instrument_id).collect();
    let prices: HashMap<Uuid, quotes::Model> = if instrument_ids.is_empty() {
        HashMap::new()
    } else {
        quotes::Entity::find()
            .filter(quotes::Column::InstrumentId.is_in(instrument_ids))
            .all(db)
            .await?
            .into_iter()
            .map(|q| (q.instrument_id, q))
            .collect()
    };

    let mut by_category: HashMap<Uuid, Decimal> = HashMap::new();
    let holdings = open
        .into_iter()
        .map(|h| {
            let price = h.instrument_id.and_then(|i| prices.get(&i)).map(|q| q.price);
            let value = holding_value(&h, price);
            *by_category.entry(h.category_id).or_default() += value;
            (h, value)
        })
        .collect();

    let active_plan = plan_versions::Entity::find()
        .filter(plan_versions::Column::AccountId.eq(account_id))
        .filter(plan_versions::Column::Status.eq("active"))
        .one(db)
        .await?;
    let targets: HashMap<Uuid, Decimal> = match &active_plan {
        Some(plan) => allocation_targets::Entity::find()
            .filter(allocation_targets::Column::PlanVersionId.eq(plan.id))
            .all(db)
            .await?
            .into_iter()
            .map(|t| (t.category_id, t.target_pct))
            .collect(),
        None => HashMap::new(),
    };
    let tolerance = active_plan.as_ref().map_or(Decimal::TWO, |p| p.tolerance_pts);
    let allocation = allocate(&categories, &by_category, active_plan.as_ref().map(|_| &targets), tolerance);

    Ok(AccountValuation { categories, holdings, prices, active_plan, targets, allocation })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn category(key: &str) -> asset_categories::Model {
        asset_categories::Model {
            id: Uuid::now_v7(),
            account_id: Uuid::nil(),
            key: key.into(),
            label: key.into(),
            color: "primary".into(),
            sort: 0,
            role: "other".into(),
        }
    }

    #[test]
    fn adherence_follows_the_formula() {
        let cats = [category("etf"), category("cash"), category("crypto")];
        let values = HashMap::from([(cats[0].id, dec!(6200)), (cats[1].id, dec!(2800)), (cats[2].id, dec!(1000))]);
        let targets = HashMap::from([(cats[0].id, dec!(60)), (cats[1].id, dec!(30)), (cats[2].id, dec!(10))]);
        let a = allocate(&cats, &values, Some(&targets), dec!(2));
        assert_eq!(a.total, dec!(10000));
        assert_eq!(a.categories[0].weight_pct, dec!(62));
        assert_eq!(a.categories[0].deviation_pts, Some(dec!(2)));
        assert!(a.categories[0].off_target);
        assert!(!a.categories[2].off_target);
        // 100 − (2 + 2 + 0)
        assert_eq!(a.adherence_pct, Some(dec!(96)));
    }

    #[test]
    fn no_plan_means_no_adherence() {
        let cats = [category("etf")];
        let a = allocate(&cats, &HashMap::new(), None, dec!(2));
        assert_eq!(a.total, Decimal::ZERO);
        assert_eq!(a.categories[0].weight_pct, Decimal::ZERO);
        assert_eq!(a.adherence_pct, None);
    }
}
