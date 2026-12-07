//! How much a portfolio moved over a period, and how much of it was the market (docs/06, "Numeri chiave").
//!
//! Two figures that are often confused, with distinct names everywhere:
//! - `change` = `end value − start value`, **new money included** ("variazione", what the balance did);
//! - `gain` = `change − (contributions at end − contributions at start)`, **market only** ("guadagno").
//!
//! Net contributions are the money the family put in and kept in: cost basis of securities, the whole balance of
//! current accounts, what was paid into deposits (their interest is return), the value of manual holdings. The live point and the
//! stored snapshots use this same definition ([`net_contribution`]), so a period that ends today compares like with
//! like.
//!
//! Periods: `month` is "this month", from the last snapshot on or before the end of the previous month (the month
//! close) to the live value; `history?range=1m` is a rolling month (today − 1 month). They differ on purpose and are
//! never shown under the same label.

use chrono::{Datelike, NaiveDate};
use rust_decimal::Decimal;
use serde::Serialize;
use utoipa::ToSchema;

use super::{
    position::{TxKind, TxLine},
    valuation::{money, pct, share_pct},
};

/// One point of the value history.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ValuePoint {
    pub day: NaiveDate,
    pub total_value: Decimal,
    pub net_contributions: Decimal,
}

/// Change and gain of a portfolio between two points.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioPeriod)]
pub struct Performance {
    /// Day of the starting point (a stored snapshot).
    pub start_day: NaiveDate,
    pub end_day: NaiveDate,
    pub start_value: Decimal,
    pub end_value: Decimal,
    /// `end − start`, new money included.
    pub change: Decimal,
    /// `change / start × 100`.
    pub change_pct: Decimal,
    /// Net new money of the period: `contributions at end − contributions at start`.
    pub contributions: Decimal,
    /// Market only: `change − contributions`.
    pub gain: Decimal,
    /// Simple return of the period: `gain / start × 100`.
    pub return_pct: Decimal,
}

/// Performance between two points.
pub fn between(start: ValuePoint, end: ValuePoint) -> Performance {
    let change = end.total_value - start.total_value;
    let contributions = end.net_contributions - start.net_contributions;
    let gain = change - contributions;
    Performance {
        start_day: start.day,
        end_day: end.day,
        start_value: money(start.total_value),
        end_value: money(end.total_value),
        change: money(change),
        change_pct: pct(share_pct(change, start.total_value)),
        contributions: money(contributions),
        gain: money(gain),
        return_pct: pct(share_pct(gain, start.total_value)),
    }
}

/// Last day of the month before `today`: the close "this month" is measured from.
pub fn previous_month_end(today: NaiveDate) -> NaiveDate {
    today.with_day(1).and_then(|d| d.pred_opt()).unwrap_or(today)
}

/// Sunday before the week of `today` (weeks start on Monday): the close "this week" is measured from.
pub fn previous_week_end(today: NaiveDate) -> NaiveDate {
    today - chrono::Duration::days(i64::from(today.weekday().num_days_from_monday()) + 1)
}

/// From the latest stored point on or before `close` to `live`. `None` when there is no such point.
pub fn since(stored: &[ValuePoint], close: NaiveDate, live: ValuePoint) -> Option<Performance> {
    stored.iter().filter(|p| p.day <= close).max_by_key(|p| p.day).map(|start| between(*start, live))
}

/// "This month": from the latest stored point on or before the previous month's end to `live`. `None` when there
/// is no such point yet (an account created this month).
pub fn month_to_date(stored: &[ValuePoint], live: ValuePoint) -> Option<Performance> {
    since(stored, previous_month_end(live.day), live)
}

/// Money paid into a deposit, from its transactions in trade order (reversed pairs removed): a balance entered by
/// hand (`value_update`) counts as paid in, deposits and transfers in add, withdrawals and transfers out subtract;
/// interest, dividends, fees and taxes are return, not contributions. `None` without transactions.
pub fn deposit_contributions(txs: &[TxLine]) -> Option<Decimal> {
    if txs.is_empty() {
        return None;
    }
    Some(txs.iter().fold(Decimal::ZERO, |paid, t| match t.kind {
        TxKind::ValueUpdate => t.amount,
        TxKind::Deposit | TxKind::TransferIn => paid + t.amount,
        TxKind::Withdrawal | TxKind::TransferOut => paid - t.amount,
        _ => paid,
    }))
}

/// Net contribution of one holding (see the module docs). `cost` is a security's cost basis, `value` its current
/// value, `paid_in` what [`deposit_contributions`] gives for a deposit.
pub fn net_contribution(kind: &str, cost: Option<Decimal>, value: Decimal, paid_in: Option<Decimal>) -> Decimal {
    match (kind, cost, paid_in) {
        (_, Some(cost), _) => cost,
        ("deposit", None, Some(paid)) => paid,
        _ => value,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn d(m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, m, day).unwrap()
    }

    fn p(m: u32, day: u32, total: Decimal, contrib: Decimal) -> ValuePoint {
        ValuePoint { day: d(m, day), total_value: total, net_contributions: contrib }
    }

    #[test]
    fn change_includes_new_money_gain_does_not() {
        let perf = between(p(1, 1, dec!(10000), dec!(9000)), p(1, 31, dec!(11500), dec!(10000)));
        assert_eq!(perf.change, dec!(1500));
        assert_eq!(perf.change_pct, dec!(15));
        assert_eq!(perf.contributions, dec!(1000));
        assert_eq!(perf.gain, dec!(500));
        assert_eq!(perf.return_pct, dec!(5));
    }

    #[test]
    fn month_starts_at_the_previous_close() {
        let stored = [p(10, 31, dec!(9000), dec!(8000)), p(11, 30, dec!(10000), dec!(9000))];
        let live = p(12, 6, dec!(10600), dec!(9500));
        let m = month_to_date(&stored, live).unwrap();
        assert_eq!(m.start_day, d(11, 30));
        assert_eq!((m.change, m.contributions, m.gain), (dec!(600), dec!(500), dec!(100)));
        // A snapshot taken this month is not the base.
        let with_today = [stored[0], stored[1], p(12, 3, dec!(1), dec!(1))];
        assert_eq!(month_to_date(&with_today, live).unwrap().start_day, d(11, 30));
        assert!(month_to_date(&[], live).is_none());
        assert_eq!(previous_month_end(d(1, 15)), NaiveDate::from_ymd_opt(2025, 12, 31).unwrap());
    }

    #[test]
    fn week_starts_at_the_previous_sunday() {
        // Sunday 6 December 2026 belongs to the week of Monday 30 November.
        assert_eq!(previous_week_end(d(12, 6)), d(11, 29));
        assert_eq!(previous_week_end(d(12, 7)), d(12, 6));
        assert_eq!(previous_week_end(d(12, 2)), d(11, 29));
        let stored = [p(11, 28, dec!(9000), dec!(9000)), p(11, 29, dec!(10000), dec!(9000))];
        let w = since(&stored, d(11, 29), p(12, 6, dec!(10600), dec!(9500))).unwrap();
        assert_eq!((w.start_day, w.gain, w.return_pct), (d(11, 29), dec!(100), dec!(1)));
        assert!(since(&stored, d(11, 27), p(12, 6, dec!(1), dec!(1))).is_none());
    }

    #[test]
    fn deposit_interest_is_not_a_contribution() {
        let line =
            |kind, amount, taxes| TxLine { kind, quantity: None, unit_price: None, amount, fees: Decimal::ZERO, taxes };
        let txs = [
            line(TxKind::Deposit, dec!(5000), Decimal::ZERO),
            line(TxKind::Interest, dec!(100), dec!(26)),
            line(TxKind::Tax, dec!(10), Decimal::ZERO),
            line(TxKind::Withdrawal, dec!(500), Decimal::ZERO),
        ];
        let paid = deposit_contributions(&txs);
        assert_eq!(paid, Some(dec!(4500)));
        assert_eq!(net_contribution("deposit", None, dec!(4564), paid), dec!(4500));
        // A balance typed in by hand is all paid in; later deposits add to it.
        let typed =
            [line(TxKind::ValueUpdate, dec!(3000), Decimal::ZERO), line(TxKind::Deposit, dec!(50), Decimal::ZERO)];
        assert_eq!(deposit_contributions(&typed), Some(dec!(3050)));
        assert_eq!(deposit_contributions(&[]), None);
        assert_eq!(net_contribution("deposit", None, dec!(800), None), dec!(800));
        assert_eq!(net_contribution("cash", None, dec!(1200), None), dec!(1200));
        assert_eq!(net_contribution("security", Some(dec!(900)), dec!(1000), None), dec!(900));
    }
}
