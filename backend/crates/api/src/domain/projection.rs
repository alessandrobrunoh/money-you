//! Goal projection (docs/features/06-obiettivi.md, "Valori derivati").
//!
//! Monthly compounding with the contribution at the start of each month:
//! `FV(n) = PV·(1+r)^n + m·((1+r)^n − 1)/r·(1+r)`, `r = expected annual return / 12`, `m` = monthly funding
//! (with `r = 0`: `PV + m·n`). The arrival month is the smallest `n` with `FV(n) ≥ target`; the monthly amount needed
//! for a deadline `n` months away is `(target − PV·(1+r)^n)·r / (((1+r)^n − 1)(1+r))` (with `r = 0`: `(target − PV)/n`).

use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::Serialize;

use super::{month, valuation::money};

/// Projections stop after 100 years: beyond that the goal is "never" reached.
pub const MAX_MONTHS: u32 = 1200;
/// Deadlines further than this are "long term" (6.1 "Lungo periodo").
pub const LONG_TERM_MONTHS: u32 = 120;
/// Under two years the horizon is short: keep the money liquid (6.3 advice).
pub const SHORT_HORIZON_MONTHS: u32 = 24;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum GoalStatus {
    Reached,
    OnTrack,
    Late,
    LongTerm,
    /// No deadline: the projection only says when.
    NoDeadline,
    /// Nothing flows in and nothing grows: the target is never reached.
    Unfunded,
}

/// When a goal is reached at its current funding and expected return, and whether that meets the deadline.
#[derive(Debug, Clone, PartialEq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalProjection)]
pub struct Projection {
    pub monthly_funding: Decimal,
    pub expected_return_pct: Decimal,
    pub progress_pct: Decimal,
    pub missing: Decimal,
    /// Months from the current month to reach the target; `None` = never (within 100 years).
    pub months_to_target: Option<u32>,
    /// Month the target is projected to be reached; for a reached goal, the month it was reached (`None` if unknown).
    pub projected_completion: Option<NaiveDate>,
    pub months_to_deadline: Option<u32>,
    /// `Some(true)` when the projected completion is not after the deadline.
    pub on_track: Option<bool>,
    /// Months between deadline and projected completion when late (0 for a reached goal with a deadline).
    pub months_late: Option<u32>,
    /// Monthly amount that reaches the target by the deadline (0 when already covered).
    pub required_monthly: Option<Decimal>,
    pub short_horizon: bool,
    pub status: GoalStatus,
}

pub struct GoalInput {
    pub saved: Decimal,
    pub target: Decimal,
    pub monthly: Decimal,
    pub expected_return_pct: Decimal,
    pub deadline: Option<NaiveDate>,
    /// When the target was reached (`goals.achieved_at`), shown as the completion of a reached goal.
    pub achieved_on: Option<NaiveDate>,
}

fn monthly_rate(annual_pct: Decimal) -> Decimal {
    annual_pct / Decimal::ONE_HUNDRED / Decimal::from(12)
}

fn pow(base: Decimal, n: u32) -> Decimal {
    (0..n).fold(Decimal::ONE, |acc, _| acc * base)
}

/// Value after `n` months.
pub fn future_value(saved: Decimal, monthly: Decimal, annual_pct: Decimal, n: u32) -> Decimal {
    let growth = Decimal::ONE + monthly_rate(annual_pct);
    (0..n).fold(saved, |fv, _| (fv + monthly) * growth)
}

/// Smallest `n` with `FV(n) ≥ target`, `None` when not within [`MAX_MONTHS`].
pub fn months_to_target(saved: Decimal, target: Decimal, monthly: Decimal, annual_pct: Decimal) -> Option<u32> {
    if saved >= target {
        return Some(0);
    }
    let growth = Decimal::ONE + monthly_rate(annual_pct);
    if monthly <= Decimal::ZERO && (saved <= Decimal::ZERO || growth <= Decimal::ONE) {
        return None;
    }
    let mut fv = saved;
    for n in 1..=MAX_MONTHS {
        fv = (fv + monthly) * growth;
        if fv >= target {
            return Some(n);
        }
    }
    None
}

/// Monthly amount that reaches `target` in `n` months (never negative). With `n = 0` everything is due now.
pub fn required_monthly(saved: Decimal, target: Decimal, annual_pct: Decimal, n: u32) -> Decimal {
    if saved >= target {
        return Decimal::ZERO;
    }
    if n == 0 {
        return money(target - saved);
    }
    let r = monthly_rate(annual_pct);
    let needed = if r.is_zero() {
        (target - saved) / Decimal::from(n)
    } else {
        let g = pow(Decimal::ONE + r, n);
        let denom = (g - Decimal::ONE) * (Decimal::ONE + r);
        if denom.is_zero() { target - saved } else { (target - saved * g) * r / denom }
    };
    money(needed.max(Decimal::ZERO))
}

/// Everything 6.1–6.3 show about a goal, relative to `today` (the current month).
pub fn project(goal: &GoalInput, today: NaiveDate) -> Projection {
    let today = month::start_of(today);
    let reached = goal.saved >= goal.target;
    let months = months_to_target(goal.saved, goal.target, goal.monthly, goal.expected_return_pct);
    // A reached goal is done: its completion is when it was reached, and it is never late.
    let completion =
        if reached { goal.achieved_on.map(month::start_of) } else { months.map(|n| month::add(today, n as i32)) };
    let deadline = goal.deadline.map(month::start_of);
    let months_to_deadline = deadline.map(|d| month::between(today, d));
    let on_track = deadline.map(|d| reached || completion.is_some_and(|c| c <= d));
    let months_late = match (deadline, completion) {
        (Some(_), _) if reached => Some(0),
        (Some(d), Some(c)) if c > d => Some(month::between(d, c)),
        _ => None,
    };
    let status = if reached {
        GoalStatus::Reached
    } else if months.is_none() && goal.monthly <= Decimal::ZERO {
        GoalStatus::Unfunded
    } else {
        match months_to_deadline {
            None => GoalStatus::NoDeadline,
            Some(m) if m > LONG_TERM_MONTHS => GoalStatus::LongTerm,
            _ if on_track == Some(true) => GoalStatus::OnTrack,
            _ => GoalStatus::Late,
        }
    };
    let progress = if goal.target.is_zero() {
        Decimal::ZERO
    } else {
        (goal.saved / goal.target * Decimal::ONE_HUNDRED).clamp(Decimal::ZERO, Decimal::ONE_HUNDRED)
    };
    Projection {
        monthly_funding: money(goal.monthly),
        expected_return_pct: goal.expected_return_pct,
        progress_pct: progress.round_dp(1),
        missing: money((goal.target - goal.saved).max(Decimal::ZERO)),
        months_to_target: months,
        projected_completion: completion,
        months_to_deadline,
        on_track,
        months_late,
        required_monthly: months_to_deadline
            .map(|n| required_monthly(goal.saved, goal.target, goal.expected_return_pct, n)),
        short_horizon: months_to_deadline.is_some_and(|m| m < SHORT_HORIZON_MONTHS),
        status,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn d(y: i32, m: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, 1).unwrap()
    }

    #[test]
    fn linear_without_return() {
        // 3000 at 180/month from zero: 16.7 → 17 months.
        assert_eq!(months_to_target(dec!(0), dec!(3000), dec!(180), dec!(0)), Some(17));
        assert_eq!(future_value(dec!(100), dec!(50), dec!(0), 4), dec!(300));
        assert_eq!(required_monthly(dec!(0), dec!(3000), dec!(0), 20), dec!(150));
    }

    #[test]
    fn compounding_shortens_the_wait() {
        let flat = months_to_target(dec!(844), dec!(100000), dec!(300), dec!(0)).unwrap();
        let grown = months_to_target(dec!(844), dec!(100000), dec!(300), dec!(6)).unwrap();
        assert_eq!(flat, 331);
        assert!(grown < flat);
        // At 300 €/month without return, 450k would take more than 100 years.
        assert_eq!(months_to_target(dec!(844), dec!(450000), dec!(300), dec!(0)), None);
        // 25 years at 6% with 300/month from 844 is roughly 212k (06-obiettivi.md), well short of 450k.
        let fv = future_value(dec!(844), dec!(300), dec!(6), 300);
        assert!(fv > dec!(205000) && fv < dec!(215000), "fv = {fv}");
        // ~644 €/month are needed instead.
        let need = required_monthly(dec!(844), dec!(450000), dec!(6), 300);
        assert!(need > dec!(630) && need < dec!(660), "need = {need}");
        // And paying exactly that reaches the target in time.
        assert!(future_value(dec!(844), need + dec!(0.01), dec!(6), 300) >= dec!(450000));
    }

    #[test]
    fn never_without_funding() {
        assert_eq!(months_to_target(dec!(0), dec!(1000), dec!(0), dec!(5)), None);
        assert_eq!(months_to_target(dec!(100), dec!(1000), dec!(0), dec!(0)), None);
        // Savings alone can grow to the target with a positive return.
        assert!(months_to_target(dec!(900), dec!(1000), dec!(0), dec!(5)).is_some());
    }

    #[test]
    fn status_against_deadline() {
        let today = d(2026, 12);
        let on_time = project(
            &GoalInput {
                saved: dec!(1860),
                target: dec!(3000),
                monthly: dec!(180),
                expected_return_pct: dec!(0),
                deadline: Some(d(2027, 8)),
                achieved_on: None,
            },
            today,
        );
        // 1140 missing / 180 → 7 months → July 2027.
        assert_eq!(on_time.months_to_target, Some(7));
        assert_eq!(on_time.projected_completion, Some(d(2027, 7)));
        assert_eq!(on_time.months_to_deadline, Some(8));
        assert_eq!(on_time.status, GoalStatus::OnTrack);
        assert_eq!(on_time.required_monthly, Some(dec!(142.5)));
        assert_eq!(on_time.missing, dec!(1140));
        assert!(on_time.short_horizon);

        let late = project(
            &GoalInput {
                saved: dec!(1150),
                target: dec!(2800),
                monthly: dec!(40),
                expected_return_pct: dec!(0),
                deadline: Some(d(2027, 6)),
                achieved_on: None,
            },
            today,
        );
        assert_eq!(late.status, GoalStatus::Late);
        assert_eq!(late.on_track, Some(false));
        // 1650 / 40 = 41.25 → 42 months → June 2030, 36 months late.
        assert_eq!(late.projected_completion, Some(d(2030, 6)));
        assert_eq!(late.months_late, Some(36));
        assert_eq!(late.required_monthly, Some(dec!(275)));

        let reached = project(
            &GoalInput {
                saved: dec!(7200),
                target: dec!(7200),
                monthly: dec!(0),
                expected_return_pct: dec!(0),
                deadline: None,
                achieved_on: None,
            },
            today,
        );
        assert_eq!(reached.status, GoalStatus::Reached);
        assert_eq!(reached.progress_pct, dec!(100));
        assert_eq!(reached.months_late, None);
        assert_eq!(reached.projected_completion, None);

        // Reached in October 2025 with a deadline that has since passed: on track, not late, done in October.
        let reached_late_deadline = project(
            &GoalInput {
                saved: dec!(3000),
                target: dec!(3000),
                monthly: dec!(0),
                expected_return_pct: dec!(0),
                deadline: Some(d(2025, 10)),
                achieved_on: Some(NaiveDate::from_ymd_opt(2025, 10, 17).unwrap()),
            },
            today,
        );
        assert_eq!(reached_late_deadline.status, GoalStatus::Reached);
        assert_eq!(reached_late_deadline.on_track, Some(true));
        assert_eq!(reached_late_deadline.months_late, Some(0));
        assert_eq!(reached_late_deadline.projected_completion, Some(d(2025, 10)));
        assert_eq!(reached_late_deadline.required_monthly, Some(dec!(0)));

        let unfunded = project(
            &GoalInput {
                saved: dec!(0),
                target: dec!(100),
                monthly: dec!(0),
                expected_return_pct: dec!(0),
                deadline: Some(d(2027, 1)),
                achieved_on: None,
            },
            today,
        );
        assert_eq!(unfunded.status, GoalStatus::Unfunded);
        assert_eq!(unfunded.months_to_target, None);
    }
}
