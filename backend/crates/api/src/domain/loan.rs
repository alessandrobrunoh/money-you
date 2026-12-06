//! Loan amortisation (French method, constant instalment), as in the loan detail screen (5.3).
//!
//! - `r = TAN / 12 / 100`, `A = P·r / (1 − (1 + r)^−n)` (or `P / n` at 0%)
//! - instalment k: `interest = round(residual × r)`, `principal = A − interest`, `residual −= principal`
//! - the last instalment absorbs the rounding drift so the residual ends at exactly zero.

use chrono::{Months, NaiveDate};
use rust_decimal::Decimal;
use serde::Serialize;

use super::{month, valuation::money};

/// Upper bound on the number of instalments (50 years of monthly payments).
pub const MAX_INSTALMENTS: i32 = 600;

/// Monthly rate from a nominal annual rate in percentage points.
pub fn monthly_rate(tan_pct: Decimal) -> Decimal {
    tan_pct / Decimal::from(1200)
}

/// The constant instalment that repays `principal` in `n` monthly payments at `tan_pct`, rounded to cents.
pub fn instalment(principal: Decimal, tan_pct: Decimal, n: u32) -> Decimal {
    if n == 0 {
        return Decimal::ZERO;
    }
    let r = monthly_rate(tan_pct);
    if r.is_zero() {
        return money(principal / Decimal::from(n));
    }
    // Discount factor v = 1 / (1 + r); v^n never overflows (it only shrinks towards zero).
    let v = Decimal::ONE / (Decimal::ONE + r);
    let mut vn = Decimal::ONE;
    for _ in 0..n {
        vn *= v;
    }
    money(principal * r / (Decimal::ONE - vn))
}

/// Due date of instalment `k` (0-based): the first due date shifted by `k` months (clamped to month end).
pub fn due_date(first_due: NaiveDate, k: u32) -> NaiveDate {
    first_due.checked_add_months(Months::new(k)).unwrap_or(first_due)
}

/// Due date of the last instalment.
pub fn last_due_date(first_due: NaiveDate, n: u32) -> NaiveDate {
    due_date(first_due, n.saturating_sub(1))
}

/// Whether the loan has an instalment due in `month` (any day of it).
pub fn runs_in(first_due: NaiveDate, n: u32, month: NaiveDate) -> bool {
    let m = month::start_of(month);
    let first = month::start_of(first_due);
    n > 0 && m >= first && m <= month::start_of(last_due_date(first_due, n))
}

/// One row of the amortisation schedule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = LoanInstalment)]
pub struct Instalment {
    /// 1-based instalment number.
    pub number: u32,
    pub due_date: NaiveDate,
    pub amount: Decimal,
    pub interest: Decimal,
    pub principal: Decimal,
    /// Debt left after this instalment.
    pub residual: Decimal,
}

/// The full amortisation schedule with the computed constant instalment.
pub fn schedule(principal: Decimal, tan_pct: Decimal, n: u32, first_due: NaiveDate) -> Vec<Instalment> {
    let r = monthly_rate(tan_pct);
    let amount = instalment(principal, tan_pct, n);
    let mut residual = money(principal);
    let mut out = Vec::with_capacity(n as usize);
    for k in 0..n {
        let interest = money(residual * r);
        let (amount, principal_part) = if k + 1 == n {
            (residual + interest, residual)
        } else {
            let part = (amount - interest).min(residual);
            (part + interest, part)
        };
        residual -= principal_part;
        out.push(Instalment {
            number: k + 1,
            due_date: due_date(first_due, k),
            amount,
            interest,
            principal: principal_part,
            residual,
        });
    }
    out
}

/// Where a loan stands on `today`: instalments due on or before it count as paid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = LoanProgress)]
pub struct Progress {
    pub paid_instalments: u32,
    pub remaining_instalments: u32,
    pub residual: Decimal,
    pub paid_pct: Decimal,
    pub interest_total: Decimal,
    pub interest_paid: Decimal,
    pub interest_remaining: Decimal,
    pub last_due_date: Option<NaiveDate>,
}

pub fn progress(principal: Decimal, rows: &[Instalment], today: NaiveDate) -> Progress {
    let paid: Vec<&Instalment> = rows.iter().filter(|i| i.due_date <= today).collect();
    let interest_total: Decimal = rows.iter().map(|i| i.interest).sum();
    let interest_paid: Decimal = paid.iter().map(|i| i.interest).sum();
    let residual = paid.last().map(|i| i.residual).unwrap_or_else(|| money(principal));
    let paid_pct = if principal.is_zero() {
        Decimal::ZERO
    } else {
        super::valuation::pct((principal - residual) / principal * Decimal::ONE_HUNDRED)
    };
    Progress {
        paid_instalments: paid.len() as u32,
        remaining_instalments: (rows.len() - paid.len()) as u32,
        residual,
        paid_pct,
        interest_total,
        interest_paid,
        interest_remaining: interest_total - interest_paid,
        last_due_date: rows.last().map(|i| i.due_date),
    }
}

#[cfg(test)]
mod tests {
    use rust_decimal::dec;

    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn french_instalment() {
        assert_eq!(instalment(dec!(10000), dec!(5), 12), dec!(856.07));
        assert_eq!(instalment(dec!(12000), dec!(4.9), 60), dec!(225.91));
        assert_eq!(instalment(dec!(1200), dec!(0), 12), dec!(100));
        assert_eq!(instalment(dec!(1000), dec!(5), 0), dec!(0));
    }

    #[test]
    fn schedule_repays_the_principal() {
        let rows = schedule(dec!(10000), dec!(5), 12, d(2026, 1, 31));
        assert_eq!(rows.len(), 12);
        assert_eq!(rows[0].interest, dec!(41.67));
        assert_eq!(rows[0].principal, dec!(814.40));
        assert_eq!(rows[0].residual, dec!(9185.60));
        assert_eq!(rows[1].due_date, d(2026, 2, 28));
        assert_eq!(rows[11].due_date, d(2026, 12, 31));
        assert_eq!(rows[11].residual, Decimal::ZERO);
        let repaid: Decimal = rows.iter().map(|r| r.principal).sum();
        assert_eq!(repaid, dec!(10000));
        // Every instalment but the last equals the constant amount; the last differs by cents at most.
        assert!(rows[..11].iter().all(|r| r.amount == dec!(856.07)));
        assert_eq!(rows[11].amount, dec!(856.12));
    }

    #[test]
    fn zero_rate_schedule() {
        let rows = schedule(dec!(1000), dec!(0), 3, d(2026, 3, 15));
        assert_eq!(
            rows.iter().map(|r| r.principal).collect::<Vec<_>>(),
            vec![dec!(333.33), dec!(333.33), dec!(333.34)]
        );
        assert!(rows.iter().all(|r| r.interest.is_zero()));
    }

    #[test]
    fn running_months_and_progress() {
        assert!(!runs_in(d(2026, 3, 15), 12, d(2026, 2, 1)));
        assert!(runs_in(d(2026, 3, 15), 12, d(2026, 3, 1)));
        assert!(runs_in(d(2026, 3, 15), 12, d(2027, 2, 1)));
        assert!(!runs_in(d(2026, 3, 15), 12, d(2027, 3, 1)));

        let rows = schedule(dec!(10000), dec!(5), 12, d(2026, 1, 15));
        let p = progress(dec!(10000), &rows, d(2026, 3, 20));
        assert_eq!(p.paid_instalments, 3);
        assert_eq!(p.remaining_instalments, 9);
        assert_eq!(p.residual, rows[2].residual);
        assert_eq!(p.interest_paid + p.interest_remaining, p.interest_total);
        assert_eq!(p.last_due_date, Some(d(2026, 12, 15)));
        let before = progress(dec!(10000), &rows, d(2025, 12, 1));
        assert_eq!(before.residual, dec!(10000));
        assert_eq!(before.paid_pct, Decimal::ZERO);
    }
}
