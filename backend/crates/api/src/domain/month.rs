//! Monthly periods are stored as a `DATE` on day 1 (decision D10).

use chrono::{Datelike, Months, NaiveDate, Utc};

use crate::error::{ApiError, ApiResult};

/// The first day of the month containing `date`.
pub fn start_of(date: NaiveDate) -> NaiveDate {
    date.with_day(1).expect("day 1 always exists")
}

/// The first day of the current month (UTC).
pub fn current() -> NaiveDate {
    start_of(Utc::now().date_naive())
}

/// `month` shifted by `delta` months (negative goes back).
pub fn add(month: NaiveDate, delta: i32) -> NaiveDate {
    let month = start_of(month);
    if delta >= 0 { month + Months::new(delta as u32) } else { month - Months::new(delta.unsigned_abs()) }
}

/// Parse `YYYY-MM` (or a full `YYYY-MM-DD`, normalised to day 1).
pub fn parse(s: &str) -> ApiResult<NaiveDate> {
    NaiveDate::parse_from_str(&format!("{s}-01"), "%Y-%m-%d")
        .or_else(|_| NaiveDate::parse_from_str(s, "%Y-%m-%d").map(start_of))
        .map_err(|_| ApiError::BadRequest(format!("Mese non valido `{s}`: usa il formato AAAA-MM")))
}

/// Whole months from `from` to `to` (0 when `to` is not after `from`).
pub fn between(from: NaiveDate, to: NaiveDate) -> u32 {
    let diff = (to.year() - from.year()) * 12 + to.month() as i32 - from.month() as i32;
    diff.max(0) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn months() {
        assert_eq!(start_of(d(2026, 12, 6)), d(2026, 12, 1));
        assert_eq!(add(d(2026, 12, 6), 1), d(2027, 1, 1));
        assert_eq!(add(d(2026, 1, 1), -2), d(2025, 11, 1));
        assert_eq!(parse("2026-03").unwrap(), d(2026, 3, 1));
        assert_eq!(parse("2026-03-17").unwrap(), d(2026, 3, 1));
        assert!(
            matches!(parse("march"), Err(ApiError::BadRequest(m)) if m == "Mese non valido `march`: usa il formato AAAA-MM")
        );
        assert_eq!(between(d(2026, 12, 1), d(2028, 6, 1)), 18);
        assert_eq!(between(d(2026, 12, 1), d(2026, 1, 1)), 0);
    }
}
