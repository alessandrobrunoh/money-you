//! Background work of the agent module, called by the scheduler in `crate::jobs`.
//!
//! [`run_due_wakes`] is safe to call from several workers at once and as often as wanted:
//!
//! - a due wake is claimed with one `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)` that moves it from
//!   `pending` to `running`, so two workers never run the same wake, and a wake that already ran is never pending;
//! - the run completes the wake only if it is still `running` (see [`super::runs::execute`]);
//! - the next wake of a schedule automation is created while holding the automation row lock, and only when
//!   the automation has no pending wake; a unique partial index (one pending wake per automation) backs this up
//!   and the insert is `ON CONFLICT DO NOTHING`, so there is never more than one.
//!
//! A wake that is not run is marked `skipped` with its reason in `wakes.skip_reason` (`paused`, `quiet_hours`,
//! `daily_limit`, `budget`, `missed`, `automation_disabled`, `invalid_rule`, `no_person`, `no_access`, `stale`,
//! `error`), also recorded in the audit trail as `agent.wake_skipped`.

use std::collections::HashMap;

use chrono::{DateTime, Datelike, Duration, NaiveTime, TimeZone, Utc};
use chrono_tz::Tz;
use entity::{audit_events, automations, persons, wakes};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseConnection, DbBackend, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect, Set, Statement, TransactionTrait,
    sea_query::{Expr, OnConflict},
};
use uuid::Uuid;

use super::{
    rules::{self, TriggerSpec, Weekday},
    runs::{self, RunSpec},
    shared,
};
use crate::{
    audit::{self, Actor},
    error::{ApiError, ApiResult},
    state::AppState,
};

/// Wakes run per call at most; the rest wait for the next tick.
const MAX_WAKES_PER_CALL: usize = 50;
/// A wake found more than this late is not run any more ("missed").
const MISSED_AFTER_HOURS: i64 = 12;
/// A wake still `running` this long after its time was abandoned by a crashed worker. Longer than
/// [`MISSED_AFTER_HOURS`] plus the longest run, so a wake being run right now is never touched.
const STALE_AFTER_HOURS: i64 = 13;

/// Run every pending wake whose time has come, then plan the next wake of each schedule automation.
/// Returns how many wakes ran.
pub async fn run_due_wakes(state: &AppState) -> anyhow::Result<usize> {
    let db = &state.db;
    recover_stale(db).await?;
    let mut ran = 0;
    for _ in 0..MAX_WAKES_PER_CALL {
        let Some(wake) = claim_next(db).await? else {
            break;
        };
        match process(state, &wake).await {
            Ok(Outcome::Ran) => ran += 1,
            Ok(Outcome::Gone) => {}
            Ok(Outcome::Skipped(reason)) => skip(db, &wake, &reason).await?,
            Err(e) => {
                tracing::warn!(error = ?e, wake_id = %wake.id, "scheduled wake failed");
                skip(db, &wake, "error").await?;
            }
        }
    }
    schedule_next(db, Utc::now()).await?;
    Ok(ran)
}

enum Outcome {
    Ran,
    /// Someone else completed or cancelled the wake meanwhile.
    Gone,
    Skipped(String),
}

fn skipped(reason: &str) -> ApiResult<Outcome> {
    Ok(Outcome::Skipped(reason.to_owned()))
}

/// Atomically move the earliest due pending wake to `running`; `None` when there is none (or all are taken).
async fn claim_next(db: &impl ConnectionTrait) -> ApiResult<Option<wakes::Model>> {
    Ok(wakes::Entity::find()
        .from_raw_sql(Statement::from_string(
            DbBackend::Postgres,
            "UPDATE wakes SET status = 'running' WHERE id = ( \
                 SELECT id FROM wakes WHERE status = 'pending' AND scheduled_at <= now() \
                 ORDER BY scheduled_at LIMIT 1 FOR UPDATE SKIP LOCKED \
             ) AND status = 'pending' RETURNING *",
        ))
        .one(db)
        .await?)
}

/// Wakes left `running` by a worker that died are closed as skipped.
async fn recover_stale(db: &DatabaseConnection) -> ApiResult<()> {
    let stale = wakes::Entity::find()
        .filter(wakes::Column::Status.eq("running"))
        .filter(wakes::Column::ScheduledAt.lt(Utc::now() - Duration::hours(STALE_AFTER_HOURS)))
        .limit(100)
        .all(db)
        .await?;
    for w in stale {
        skip(db, &w, "stale").await?;
    }
    Ok(())
}

/// `running` → `skipped` with its reason, guarded so a wake completed meanwhile is left alone, plus an audit event.
async fn skip(db: &DatabaseConnection, wake: &wakes::Model, reason: &str) -> ApiResult<()> {
    let txn = db.begin().await?;
    let res = wakes::Entity::update_many()
        .col_expr(wakes::Column::Status, Expr::value("skipped"))
        .col_expr(wakes::Column::SkipReason, Expr::value(reason))
        .filter(wakes::Column::Id.eq(wake.id))
        .filter(wakes::Column::Status.eq("running"))
        .exec(&txn)
        .await?;
    if res.rows_affected == 1 {
        audit::Event {
            household_id: wake.household_id,
            account_id: None,
            actor: Actor::System,
            action: "agent.wake_skipped",
            subject_id: Some(wake.id),
            before: None,
            after: Some(serde_json::json!({ "reason": reason, "automationId": wake.automation_id })),
        }
        .record(&txn)
        .await?;
    }
    txn.commit().await?;
    Ok(())
}

async fn process(state: &AppState, wake: &wakes::Model) -> ApiResult<Outcome> {
    let db = &state.db;
    let settings = shared::load_settings(db, wake.household_id).await?;
    if shared::is_paused(&settings) {
        return skipped("paused");
    }
    let now = Utc::now();
    if now - wake.scheduled_at.with_timezone(&Utc) > Duration::hours(MISSED_AFTER_HOURS) {
        return skipped("missed");
    }
    let tz = shared::household_tz(&settings);
    if shared::in_quiet_hours(now.with_timezone(&tz).time(), settings.quiet_from, settings.quiet_to) {
        return skipped("quiet_hours");
    }
    let (day_start, day_end) = shared::local_day_bounds(now, tz);
    let ran_today = wakes::Entity::find()
        .filter(wakes::Column::HouseholdId.eq(wake.household_id))
        .filter(wakes::Column::Id.ne(wake.id))
        .filter(wakes::Column::Status.is_in(["running", "done"]))
        .filter(wakes::Column::ScheduledAt.gte(day_start))
        .filter(wakes::Column::ScheduledAt.lt(day_end))
        .count(db)
        .await?;
    if ran_today >= settings.max_wakes_per_day.max(0) as u64 {
        return skipped("daily_limit");
    }

    let automation = match wake.automation_id {
        Some(id) => match automations::Entity::find_by_id(id).one(db).await? {
            Some(a) if a.enabled && a.household_id == wake.household_id => Some(a),
            _ => return skipped("automation_disabled"),
        },
        None => None,
    };
    let rule = match &automation {
        Some(a) => match rules::parse_rule(&a.trigger, &a.action, Some(&a.notify), a.account_id.is_some()) {
            Ok(rule) => Some(rule),
            Err(_) => return skipped("invalid_rule"),
        },
        None => None,
    };

    // The agent always acts with a person's permissions: the automation's owner, or whoever planned the wake.
    let person_id = match &automation {
        Some(a) => Some(a.owner_person_id),
        None => wake_creator(db, wake).await?,
    };
    let person = match person_id {
        Some(id) => persons::Entity::find_by_id(id).one(db).await?.filter(|p| p.household_id == wake.household_id),
        None => None,
    };
    let Some(person) = person else {
        return skipped("no_person");
    };
    let Some(scope) = shared::scope_for_person(db, person).await? else {
        return skipped("no_person");
    };

    let account = match automation.as_ref().and_then(|a| a.account_id) {
        Some(account_id) => match scope.accounts.iter().find(|a| a.account.id == account_id) {
            Some(a) => Some((a.account.clone(), a.permissions.clone())),
            None => return skipped("no_access"),
        },
        None => shared::default_account(db, &scope).await?.map(|a| (a.account, a.permissions)),
    };
    let trigger_label = match &automation {
        Some(a) => format!("Automazione «{}»", a.name),
        None => wake.label.clone(),
    };
    let spec = RunSpec { trigger_label, account, automation: automation.as_ref().zip(rule) };
    match runs::execute(state, &scope, spec, Some(wake.clone())).await {
        Ok(_) => Ok(Outcome::Ran),
        Err(ApiError::Conflict(msg)) if msg == shared::BUDGET_EXHAUSTED => skipped("budget"),
        Err(ApiError::Conflict(msg)) if msg == shared::AGENT_PAUSED => skipped("paused"),
        Err(ApiError::Conflict(msg)) if msg == runs::WAKE_NOT_RUNNING => Ok(Outcome::Gone),
        Err(e) => Err(e),
    }
}

/// Who created a wake without automation (`POST /agent/wakes`), from the audit trail.
async fn wake_creator(db: &impl ConnectionTrait, wake: &wakes::Model) -> ApiResult<Option<Uuid>> {
    Ok(audit_events::Entity::find()
        .filter(audit_events::Column::HouseholdId.eq(wake.household_id))
        .filter(audit_events::Column::Action.eq("agent.wake_created"))
        .filter(audit_events::Column::SubjectId.eq(wake.id))
        .order_by_asc(audit_events::Column::CreatedAt)
        .one(db)
        .await?
        .and_then(|e| e.actor_person_id))
}

/// Give every enabled schedule automation its next pending wake (in the household's time zone), unless it
/// already has one.
async fn schedule_next(db: &DatabaseConnection, now: DateTime<Utc>) -> ApiResult<usize> {
    let candidates = automations::Entity::find()
        .filter(automations::Column::Enabled.eq(true))
        .filter(Expr::cust("trigger->>'type' = 'schedule'"))
        .all(db)
        .await?;
    let mut zones: HashMap<Uuid, Tz> = HashMap::new();
    let mut created = 0;
    for candidate in candidates {
        let tz = match zones.get(&candidate.household_id) {
            Some(tz) => *tz,
            None => {
                let tz = shared::household_tz(&shared::load_settings(db, candidate.household_id).await?);
                zones.insert(candidate.household_id, tz);
                tz
            }
        };
        let txn = db.begin().await?;
        // The row lock serialises concurrent schedulers on this automation.
        let Some(a) = automations::Entity::find_by_id(candidate.id).lock_exclusive().one(&txn).await? else {
            continue;
        };
        if !a.enabled {
            continue;
        }
        let pending = wakes::Entity::find()
            .filter(wakes::Column::AutomationId.eq(a.id))
            .filter(wakes::Column::Status.eq("pending"))
            .count(&txn)
            .await?;
        if pending > 0 {
            continue;
        }
        let Ok(rule) = rules::parse_rule(&a.trigger, &a.action, Some(&a.notify), a.account_id.is_some()) else {
            continue;
        };
        let TriggerSpec::Schedule { time, days } = &rule.trigger else {
            continue;
        };
        let Ok(time) = NaiveTime::parse_from_str(time, "%H:%M") else {
            continue;
        };
        let Some(at) = next_occurrence(now, tz, time, days) else {
            continue;
        };
        let wake_id = Uuid::now_v7();
        let inserted = wakes::Entity::insert(wakes::ActiveModel {
            id: Set(wake_id),
            household_id: Set(a.household_id),
            automation_id: Set(Some(a.id)),
            kind: Set("scheduled".into()),
            label: Set(a.name.clone()),
            scheduled_at: Set(at.fixed_offset()),
            status: Set("pending".into()),
            created_at: Set(Utc::now().into()),
            skip_reason: Set(None),
        })
        .on_conflict(one_pending_wake_per_automation())
        .exec_without_returning(&txn)
        .await?;
        if inserted == 0 {
            // A pending wake appeared meanwhile (e.g. created through `POST /agent/wakes`): it is the next one.
            continue;
        }
        let Some(wake) = wakes::Entity::find_by_id(wake_id).one(&txn).await? else {
            continue;
        };
        audit::Event {
            household_id: a.household_id,
            account_id: a.account_id,
            actor: Actor::System,
            action: "agent.wake_scheduled",
            subject_id: Some(wake.id),
            before: None,
            after: Some(serde_json::json!({ "automationId": a.id, "scheduledAt": wake.scheduled_at })),
        }
        .record(&txn)
        .await?;
        txn.commit().await?;
        created += 1;
    }
    Ok(created)
}

/// `ON CONFLICT (automation_id) WHERE status = 'pending' AND automation_id IS NOT NULL DO NOTHING`: matches the
/// unique partial index `wakes_one_pending_per_automation_key`.
pub(super) fn one_pending_wake_per_automation() -> OnConflict {
    OnConflict::column(wakes::Column::AutomationId)
        .target_and_where(Expr::cust("status = 'pending' AND automation_id IS NOT NULL"))
        .do_nothing()
        .to_owned()
}

fn weekday(d: chrono::Weekday) -> Weekday {
    match d {
        chrono::Weekday::Mon => Weekday::Mon,
        chrono::Weekday::Tue => Weekday::Tue,
        chrono::Weekday::Wed => Weekday::Wed,
        chrono::Weekday::Thu => Weekday::Thu,
        chrono::Weekday::Fri => Weekday::Fri,
        chrono::Weekday::Sat => Weekday::Sat,
        chrono::Weekday::Sun => Weekday::Sun,
    }
}

/// The first local `time` strictly after `now` on one of `days` (every day when empty), as a UTC instant.
/// A time that does not exist on a DST change day moves forward by the gap.
pub(super) fn next_occurrence(now: DateTime<Utc>, tz: Tz, time: NaiveTime, days: &[Weekday]) -> Option<DateTime<Utc>> {
    let today = now.with_timezone(&tz).date_naive();
    (0..=7).find_map(|offset| {
        let date = today + Duration::days(offset);
        if !days.is_empty() && !days.contains(&weekday(date.weekday())) {
            return None;
        }
        let local = date.and_time(time);
        let at =
            (0..3).find_map(|h| tz.from_local_datetime(&(local + Duration::hours(h))).earliest())?.with_timezone(&Utc);
        (at > now).then_some(at)
    })
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    fn utc(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&Utc)).unwrap_or_default()
    }

    fn at(h: u32, m: u32) -> NaiveTime {
        NaiveTime::from_hms_opt(h, m, 0).unwrap_or_default()
    }

    #[test]
    fn next_occurrence_is_in_the_household_time_zone() {
        // Monday 2026-12-07 06:00 UTC = 07:00 in Rome: 08:00 Rome today is 07:00 UTC.
        let now = utc("2026-12-07T06:00:00Z");
        assert_eq!(next_occurrence(now, chrono_tz::Europe::Rome, at(8, 0), &[]), Some(utc("2026-12-07T07:00:00Z")));
        // Already past today: tomorrow.
        let later = utc("2026-12-07T09:00:00Z");
        assert_eq!(next_occurrence(later, chrono_tz::Europe::Rome, at(8, 0), &[]), Some(utc("2026-12-08T07:00:00Z")));
        // Tokyo is UTC+9: 08:00 there on Tuesday is Monday 23:00 UTC.
        assert_eq!(next_occurrence(later, chrono_tz::Asia::Tokyo, at(8, 0), &[]), Some(utc("2026-12-07T23:00:00Z")));
    }

    #[test]
    fn next_occurrence_respects_weekdays() {
        // Monday after 08:00: next Monday-only run is a week later.
        let now = utc("2026-12-07T09:00:00Z");
        assert_eq!(
            next_occurrence(now, chrono_tz::Europe::Rome, at(8, 0), &[Weekday::Mon]),
            Some(utc("2026-12-14T07:00:00Z"))
        );
        assert_eq!(
            next_occurrence(now, chrono_tz::Europe::Rome, at(8, 0), &[Weekday::Fri, Weekday::Sat]),
            Some(utc("2026-12-11T07:00:00Z"))
        );
    }

    #[test]
    fn next_occurrence_skips_the_dst_gap() {
        // 2027-03-28 02:30 does not exist in Rome (clocks jump 02:00 → 03:00): run at 03:30 local = 01:30 UTC.
        let now = utc("2027-03-27T12:00:00Z");
        let next = next_occurrence(now, chrono_tz::Europe::Rome, at(2, 30), &[Weekday::Sun]);
        assert_eq!(next, Some(utc("2027-03-28T01:30:00Z")));
        assert_eq!(next.map(|n| chrono_tz::Europe::Rome.from_utc_datetime(&n.naive_utc()).time()), Some(at(3, 30)));
    }
}
