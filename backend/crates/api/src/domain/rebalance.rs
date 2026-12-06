//! Rebalancing (4.6): how to move the portfolio towards the plan's category targets. Computed on request, never
//! stored until the user turns the moves into items of the monthly run. The app records, it does not trade (D2).
//!
//! - `contributions`: only the new money is allocated (never sell). It goes to the most under-weight categories
//!   first ("water filling"): there is a level `T` such that every category that gets money ends at
//!   `T × target%`, and every category already above that level gets nothing.
//! - `full`: also sell from over-weight categories so that every category lands exactly on `total_after × target%`.
//!
//! All moves are rounded to cents and their sum always equals the amount (the rounding residual goes to the largest
//! move), so buys − sells = amount.

use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::valuation::{money, pct, share_pct};

const HUNDRED: Decimal = Decimal::ONE_HUNDRED;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
#[schema(as = RebalanceMode)]
pub enum Mode {
    /// Buy only with the new money.
    Contributions,
    /// Buy and sell to land on the targets.
    Full,
}

#[derive(Debug, Clone)]
pub struct CategoryInput {
    pub id: Uuid,
    /// Current value in EUR.
    pub current: Decimal,
    /// Target in percentage points (the targets sum to 100).
    pub target_pct: Decimal,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CategoryResult {
    pub id: Uuid,
    pub current: Decimal,
    pub current_pct: Decimal,
    pub target_pct: Decimal,
    /// What the category would be worth exactly on target after the amount is added.
    pub target_value: Decimal,
    /// Positive buy, negative sell, zero when untouched.
    pub delta: Decimal,
    pub after: Decimal,
    pub after_pct: Decimal,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Rebalance {
    pub total_before: Decimal,
    pub total_after: Decimal,
    pub categories: Vec<CategoryResult>,
    pub adherence_before: Decimal,
    pub adherence_after: Decimal,
}

impl Rebalance {
    pub fn bought(&self) -> Decimal {
        self.categories.iter().map(|c| c.delta).filter(|d| d.is_sign_positive()).sum()
    }

    pub fn sold(&self) -> Decimal {
        -self.categories.iter().map(|c| c.delta).filter(|d| d.is_sign_negative()).sum::<Decimal>()
    }
}

/// `clamp(100 − Σ |weight − target|, 0, 100)` with full precision.
pub fn adherence(values: &[(Decimal, Decimal)]) -> Decimal {
    let total: Decimal = values.iter().map(|(v, _)| *v).sum();
    let dev: Decimal = values.iter().map(|(v, t)| (share_pct(*v, total) - t).abs()).sum();
    (HUNDRED - dev).clamp(Decimal::ZERO, HUNDRED)
}

/// Compute the moves. `amount` must be ≥ 0 (callers validate).
pub fn compute(categories: &[CategoryInput], amount: Decimal, mode: Mode) -> Rebalance {
    let amount = amount.max(Decimal::ZERO);
    let total_before: Decimal = categories.iter().map(|c| c.current).sum();
    let total_after = total_before + amount;

    let raw: Vec<Decimal> = match mode {
        Mode::Full => categories.iter().map(|c| total_after * c.target_pct / HUNDRED - c.current).collect(),
        Mode::Contributions => water_fill(categories, amount),
    };
    let deltas = round_preserving_sum(&raw, money(amount), mode == Mode::Contributions);

    let results: Vec<CategoryResult> = categories
        .iter()
        .zip(&deltas)
        .map(|(c, delta)| {
            let after = c.current + delta;
            CategoryResult {
                id: c.id,
                current: money(c.current),
                current_pct: pct(share_pct(c.current, total_before)),
                target_pct: c.target_pct,
                target_value: money(total_after * c.target_pct / HUNDRED),
                delta: *delta,
                after: money(after),
                after_pct: pct(share_pct(after, total_after)),
            }
        })
        .collect();

    let before: Vec<_> = categories.iter().map(|c| (c.current, c.target_pct)).collect();
    let after: Vec<_> = categories.iter().zip(&deltas).map(|(c, d)| (c.current + d, c.target_pct)).collect();
    Rebalance {
        total_before: money(total_before),
        total_after: money(total_after),
        categories: results,
        adherence_before: pct(adherence(&before)),
        adherence_after: pct(adherence(&after)),
    }
}

/// Buys only: find the level `T` with `Σ max(0, T·t_i − c_i) = amount` and buy `max(0, T·t_i − c_i)`.
fn water_fill(categories: &[CategoryInput], amount: Decimal) -> Vec<Decimal> {
    if amount.is_zero() {
        return vec![Decimal::ZERO; categories.len()];
    }
    // Categories with a target, ordered by "fill ratio" c / t: the most under-weight come first.
    let mut order: Vec<(usize, Decimal)> = categories
        .iter()
        .enumerate()
        .filter(|(_, c)| c.target_pct > Decimal::ZERO)
        .map(|(i, c)| (i, c.current.max(Decimal::ZERO) * HUNDRED / c.target_pct))
        .collect();
    if order.is_empty() {
        return vec![Decimal::ZERO; categories.len()];
    }
    order.sort_by_key(|a| a.1);

    let mut sum_t = Decimal::ZERO;
    let mut sum_c = Decimal::ZERO;
    let mut level = Decimal::ZERO;
    for (k, (i, _)) in order.iter().enumerate() {
        sum_t += categories[*i].target_pct / HUNDRED;
        sum_c += categories[*i].current.max(Decimal::ZERO);
        level = (amount + sum_c) / sum_t;
        match order.get(k + 1) {
            Some((_, next_ratio)) if level > *next_ratio => continue,
            _ => break,
        }
    }
    categories
        .iter()
        .map(|c| (level * c.target_pct / HUNDRED - c.current.max(Decimal::ZERO)).max(Decimal::ZERO))
        .collect()
}

/// Round every move to cents and push the residual onto the largest one, so the sum is exactly `amount`.
/// With `non_negative`, a negative result is impossible because the residual lands on the largest buy.
fn round_preserving_sum(raw: &[Decimal], amount: Decimal, non_negative: bool) -> Vec<Decimal> {
    let mut out: Vec<Decimal> = raw.iter().map(|d| money(*d)).collect();
    if out.is_empty() {
        return out;
    }
    let residual = amount - out.iter().copied().sum::<Decimal>();
    if !residual.is_zero() {
        let (idx, _) = out.iter().enumerate().max_by(|a, b| a.1.abs().cmp(&b.1.abs())).unwrap_or((0, &Decimal::ZERO));
        out[idx] += residual;
        if non_negative && out[idx].is_sign_negative() {
            out[idx] = Decimal::ZERO;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn cat(current: Decimal, target: Decimal) -> CategoryInput {
        CategoryInput { id: Uuid::now_v7(), current, target_pct: target }
    }

    fn deltas(r: &Rebalance) -> Vec<Decimal> {
        r.categories.iter().map(|c| c.delta).collect()
    }

    #[test]
    fn contributions_fill_the_most_under_weight_first() {
        // 6000 / 3000 / 1000 vs 50 / 30 / 20 → after 1000: 11000 × 20% = 2200 crypto, so all money goes there.
        let cats = [cat(dec!(6000), dec!(50)), cat(dec!(3000), dec!(30)), cat(dec!(1000), dec!(20))];
        let r = compute(&cats, dec!(1000), Mode::Contributions);
        assert_eq!(deltas(&r), vec![dec!(0), dec!(0), dec!(1000)]);
        assert_eq!(r.total_after, dec!(11000));
        assert!(r.adherence_after > r.adherence_before);
    }

    #[test]
    fn contributions_split_once_levels_meet() {
        // 50/50 targets, 1000 vs 0: the first 1000 goes to B, the next 200 is split evenly.
        let cats = [cat(dec!(1000), dec!(50)), cat(dec!(0), dec!(50))];
        let r = compute(&cats, dec!(1200), Mode::Contributions);
        assert_eq!(deltas(&r), vec![dec!(100), dec!(1100)]);
        assert_eq!(r.categories[0].after, r.categories[1].after);
    }

    #[test]
    fn contributions_reach_targets_when_possible_and_spread_the_rest() {
        let cats = [cat(dec!(400), dec!(60)), cat(dec!(400), dec!(40))];
        // After 1200: 2000 × 60% = 1200 (+800), 2000 × 40% = 800 (+400): exactly on target.
        let r = compute(&cats, dec!(1200), Mode::Contributions);
        assert_eq!(deltas(&r), vec![dec!(800), dec!(400)]);
        assert_eq!(r.adherence_after, dec!(100));
    }

    #[test]
    fn contributions_never_sell_and_preserve_the_sum() {
        let cats = [
            cat(dec!(5123.17), dec!(33.3)),
            cat(dec!(17.01), dec!(33.3)),
            cat(dec!(9000), dec!(33.4)),
            cat(dec!(250), dec!(0)),
        ];
        for amount in [dec!(0), dec!(0.01), dec!(99.99), dec!(1000), dec!(123456.78)] {
            let r = compute(&cats, amount, Mode::Contributions);
            assert!(r.categories.iter().all(|c| c.delta >= Decimal::ZERO), "negative buy for {amount}");
            assert_eq!(r.categories.iter().map(|c| c.delta).sum::<Decimal>(), amount);
            assert_eq!(r.categories[3].delta, Decimal::ZERO, "a 0% target never gets money");
        }
    }

    #[test]
    fn empty_portfolio_follows_the_targets() {
        let cats = [cat(dec!(0), dec!(70)), cat(dec!(0), dec!(30))];
        let r = compute(&cats, dec!(1000), Mode::Contributions);
        assert_eq!(deltas(&r), vec![dec!(700), dec!(300)]);
    }

    #[test]
    fn full_lands_on_targets_and_sells_the_excess() {
        let cats = [cat(dec!(6000), dec!(50)), cat(dec!(3000), dec!(30)), cat(dec!(1000), dec!(20))];
        let r = compute(&cats, dec!(1000), Mode::Full);
        // 11000 → 5500 / 3300 / 2200.
        assert_eq!(deltas(&r), vec![dec!(-500), dec!(300), dec!(1200)]);
        assert_eq!(r.bought() - r.sold(), dec!(1000));
        assert_eq!(r.adherence_after, dec!(100));
        assert!(r.categories.iter().all(|c| c.after == c.target_value));
    }

    #[test]
    fn full_rounding_keeps_the_sum() {
        let cats = [cat(dec!(100), dec!(33.3333)), cat(dec!(200), dec!(33.3333)), cat(dec!(300), dec!(33.3334))];
        let r = compute(&cats, dec!(100), Mode::Full);
        assert_eq!(r.categories.iter().map(|c| c.delta).sum::<Decimal>(), dec!(100));
    }
}
