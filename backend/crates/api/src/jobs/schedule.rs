//! When a job is due: pure functions of "now" and the job's last run (from `job_runs`), so every API instance
//! reaches the same answer.

use std::time::Duration;

use chrono::{DateTime, Datelike, NaiveDate, TimeZone, Timelike, Utc, Weekday};
use chrono_tz::Europe::Rome;

/// A daily job that failed is retried this often until it succeeds (instead of waiting for the next day).
pub const DAILY_RETRY: Duration = Duration::from_secs(15 * 60);

/// Market hours in Europe/Rome, weekdays: from the European open to the US close.
const MARKET_OPEN_HOUR: u32 = 9;
const MARKET_CLOSE_HOUR: u32 = 22;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Schedule {
    /// At least this long after the previous run (by any instance).
    Every(Duration),
    /// `open` during market hours (weekdays 09:00–22:00 Europe/Rome), `closed` otherwise.
    MarketHours { open: Duration, closed: Duration },
    /// Once a day at this Europe/Rome wall-clock time. A missed run (the API was down) is caught up once, as soon
    /// as the scheduler is back; a restart never runs it twice for the same occurrence.
    DailyAt { hour: u32, minute: u32 },
}

/// The facts about the previous run that scheduling needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LastRun {
    pub at: DateTime<Utc>,
    pub ok: bool,
}

impl Schedule {
    pub fn is_due(&self, now: DateTime<Utc>, last: Option<&LastRun>) -> bool {
        let Some(last) = last else { return true };
        let elapsed = (now - last.at).to_std().unwrap_or(Duration::ZERO);
        match *self {
            Schedule::Every(every) => elapsed >= every,
            Schedule::MarketHours { open, closed } => elapsed >= if is_market_hours(now) { open } else { closed },
            Schedule::DailyAt { hour, minute } => {
                last.at < last_occurrence(now, hour, minute) || (!last.ok && elapsed >= DAILY_RETRY)
            }
        }
    }

    /// Human description for status pages ("every 60s", "daily at 23:30 Europe/Rome").
    pub fn describe(&self) -> String {
        match *self {
            Schedule::Every(d) => format!("every {}", human(d)),
            Schedule::MarketHours { open, closed } => {
                format!("every {} in market hours, every {} otherwise", human(open), human(closed))
            }
            Schedule::DailyAt { hour, minute } => format!("daily at {hour:02}:{minute:02} Europe/Rome"),
        }
    }
}

fn human(d: Duration) -> String {
    let secs = d.as_secs();
    match secs {
        s if s >= 3600 && s % 3600 == 0 => format!("{}h", s / 3600),
        s if s >= 60 && s % 60 == 0 => format!("{}min", s / 60),
        s => format!("{s}s"),
    }
}

/// Weekdays 09:00–22:00 in Europe/Rome.
pub fn is_market_hours(now: DateTime<Utc>) -> bool {
    let local = now.with_timezone(&Rome);
    let weekday = !matches!(local.weekday(), Weekday::Sat | Weekday::Sun);
    weekday && (MARKET_OPEN_HOUR..MARKET_CLOSE_HOUR).contains(&local.hour())
}

/// The most recent `hour:minute` Europe/Rome at or before `now`.
pub fn last_occurrence(now: DateTime<Utc>, hour: u32, minute: u32) -> DateTime<Utc> {
    let today = now.with_timezone(&Rome).date_naive();
    let candidate = rome_at(today, hour, minute);
    if candidate <= now { candidate } else { rome_at(today.pred_opt().unwrap_or(today), hour, minute) }
}

/// `hour:minute` on `day` in Europe/Rome. A time skipped by the spring DST change falls an hour later.
fn rome_at(day: NaiveDate, hour: u32, minute: u32) -> DateTime<Utc> {
    let naive = day.and_hms_opt(hour.min(23), minute.min(59), 0).unwrap_or_default();
    Rome.from_local_datetime(&naive)
        .earliest()
        .or_else(|| Rome.from_local_datetime(&(naive + chrono::Duration::hours(1))).earliest())
        .map(|t| t.with_timezone(&Utc))
        .unwrap_or_else(|| naive.and_utc())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        s.parse().unwrap()
    }

    fn ok(s: &str) -> LastRun {
        LastRun { at: at(s), ok: true }
    }

    #[test]
    fn intervals_wait_for_the_elapsed_time() {
        let every = Schedule::Every(Duration::from_secs(60));
        assert!(every.is_due(at("2026-12-07T10:00:00Z"), None));
        assert!(!every.is_due(at("2026-12-07T10:00:59Z"), Some(&ok("2026-12-07T10:00:00Z"))));
        assert!(every.is_due(at("2026-12-07T10:01:00Z"), Some(&ok("2026-12-07T10:00:00Z"))));
        // A clock slightly behind another instance's never makes a job due early.
        assert!(!every.is_due(at("2026-12-07T09:59:00Z"), Some(&ok("2026-12-07T10:00:00Z"))));
    }

    #[test]
    fn quotes_refresh_faster_in_market_hours() {
        let quotes = Schedule::MarketHours { open: Duration::from_secs(900), closed: Duration::from_secs(3600) };
        // Monday 7 December, 11:00 in Rome (10:00 UTC): market hours.
        assert!(is_market_hours(at("2026-12-07T10:00:00Z")));
        assert!(quotes.is_due(at("2026-12-07T10:15:00Z"), Some(&ok("2026-12-07T10:00:00Z"))));
        // Sunday: hourly.
        assert!(!is_market_hours(at("2026-12-06T10:00:00Z")));
        assert!(!quotes.is_due(at("2026-12-06T10:15:00Z"), Some(&ok("2026-12-06T10:00:00Z"))));
        assert!(quotes.is_due(at("2026-12-06T11:00:00Z"), Some(&ok("2026-12-06T10:00:00Z"))));
        // Monday 22:30 in Rome: closed.
        assert!(!is_market_hours(at("2026-12-07T21:30:00Z")));
    }

    #[test]
    fn daily_jobs_run_once_per_occurrence() {
        let snapshots = Schedule::DailyAt { hour: 23, minute: 30 };
        // 23:30 in Rome is 22:30 UTC in winter.
        assert_eq!(last_occurrence(at("2026-12-07T22:45:00Z"), 23, 30), at("2026-12-07T22:30:00Z"));
        assert_eq!(last_occurrence(at("2026-12-07T12:00:00Z"), 23, 30), at("2026-12-06T22:30:00Z"));
        // Ran at 23:30 yesterday: not again before tonight, even after a restart.
        let yesterday = ok("2026-12-06T22:30:05Z");
        assert!(!snapshots.is_due(at("2026-12-07T12:00:00Z"), Some(&yesterday)));
        assert!(snapshots.is_due(at("2026-12-07T22:30:00Z"), Some(&yesterday)));
        let tonight = ok("2026-12-07T22:30:10Z");
        assert!(!snapshots.is_due(at("2026-12-07T22:45:00Z"), Some(&tonight)));
    }

    #[test]
    fn daily_jobs_catch_up_once_after_downtime() {
        let snapshots = Schedule::DailyAt { hour: 23, minute: 30 };
        // Down from Friday to Monday morning: one catch-up run, then wait for Monday night.
        let friday = ok("2026-12-04T22:30:00Z");
        assert!(snapshots.is_due(at("2026-12-07T07:00:00Z"), Some(&friday)));
        let caught_up = ok("2026-12-07T07:00:00Z");
        assert!(!snapshots.is_due(at("2026-12-07T07:00:15Z"), Some(&caught_up)));
        assert!(!snapshots.is_due(at("2026-12-07T20:00:00Z"), Some(&caught_up)));
    }

    #[test]
    fn failed_daily_runs_are_retried() {
        let promotion = Schedule::DailyAt { hour: 0, minute: 5 };
        let failed = LastRun { at: at("2026-12-06T23:05:00Z"), ok: false };
        assert!(!promotion.is_due(at("2026-12-06T23:10:00Z"), Some(&failed)));
        assert!(promotion.is_due(at("2026-12-06T23:20:00Z"), Some(&failed)));
    }

    #[test]
    fn summer_time_and_descriptions() {
        // 00:05 in Rome is 22:05 UTC the previous day in summer.
        assert_eq!(last_occurrence(at("2026-07-01T23:00:00Z"), 0, 5), at("2026-07-01T22:05:00Z"));
        // 02:30 does not exist on 29 March 2026 in Rome: it falls at 03:30 CEST.
        assert_eq!(rome_at(NaiveDate::from_ymd_opt(2026, 3, 29).unwrap(), 2, 30), at("2026-03-29T01:30:00Z"));
        assert_eq!(Schedule::Every(Duration::from_secs(60)).describe(), "every 1min");
        assert_eq!(Schedule::DailyAt { hour: 0, minute: 5 }.describe(), "daily at 00:05 Europe/Rome");
    }
}
