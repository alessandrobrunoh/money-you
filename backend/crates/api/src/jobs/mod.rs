//! Background scheduler: periodic jobs run inside the API process when `JOBS_ENABLED=true`.
//!
//! Each job is a function `async fn(&AppState) -> anyhow::Result<usize>` (the count is what it processed) that is
//! safe to run more than once. The jobs live next to the data they touch:
//!
//! | Job name | Schedule | Function |
//! |---|---|---|
//! | `agent-wakes` | every 60 s | [`crate::routes::agent::jobs::run_due_wakes`] |
//! | `mail-outbox` | every 60 s | [`crate::mail::deliver_pending`] |
//! | `quotes` | every 15 min in market hours (weekdays 09:00–22:00 Rome), hourly otherwise | [`crate::prices::refresh_quotes`] |
//! | `price-alerts` | every 5 min | [`crate::routes::portfolio::jobs::check_alerts`] |
//! | `expirations` (approvals, invitations, grants) | hourly | [`crate::routes::households::jobs::expire_stale`] |
//! | `portfolio-snapshots` | daily at 23:30 Europe/Rome | [`crate::routes::portfolio::jobs::snapshot_all`] |
//! | `plan-promotion` (scheduled plans) | daily at 00:05 Europe/Rome | [`crate::routes::plans::jobs::promote_scheduled`] |
//!
//! # How it runs
//!
//! [`spawn`] starts one Tokio task that wakes every [`TICK`] and, for each job not already running in this process,
//! spawns a task that:
//!
//! 1. reads the job's row in `job_runs` and asks its [`Schedule`] whether it is due. Intervals count from the last
//!    run by *any* instance; daily jobs run once per occurrence, catch up once after downtime and never run twice
//!    for the same day after a restart (a failed daily run is retried every [`schedule::DAILY_RETRY`]);
//! 2. takes `pg_try_advisory_lock(hashtext(name))` on a dedicated connection, so only one API instance runs a job
//!    at a time (if another holds it, this instance skips), and re-checks the schedule under the lock;
//! 3. runs the job in its own task, so an error or a panic is caught, logged and recorded without stopping the
//!    loop;
//! 4. upserts `job_runs` (`last_run_at` = start, `last_status` ok|error, `last_error`, `last_count`) and unlocks.
//!
//! The loop has no shutdown hook of its own: it ends when the runtime is dropped as the process exits.
//!
//! # Adding a job
//!
//! Write `pub async fn my_job(state: &AppState) -> anyhow::Result<usize>` in the module that owns the data (in a
//! `jobs.rs` next to its routes), make it idempotent and bounded (it may run again after a crash, and on another
//! instance), then add a line to [`registry`] with a unique kebab-case name and a [`Schedule`]. It shows up in
//! [`job_names`], [`job_status`] and [`run_job_now`] automatically.
//!
//! # Admin
//!
//! [`job_status`] returns every job with its schedule and last run, ready to serialize; a future read-only route
//! (e.g. `GET /admin/jobs`) can return it as is. [`run_job_now`] runs a job immediately (still under its lock).

mod runner;
pub mod schedule;

use std::{
    collections::HashMap,
    future::Future,
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use chrono::{DateTime, FixedOffset};
use entity::job_runs;
use sea_orm::{ColumnTrait, DatabaseConnection, EntityTrait, QueryFilter};
use serde::Serialize;
use tokio::{task::JoinHandle, time::MissedTickBehavior};

pub use runner::{RunOutcome, execute, last_run};
pub use schedule::Schedule;

use crate::state::AppState;

/// How often the scheduler checks which jobs are due.
pub const TICK: Duration = Duration::from_secs(15);

type JobFuture = Pin<Box<dyn Future<Output = anyhow::Result<usize>> + Send>>;
type JobFn = Arc<dyn Fn(AppState) -> JobFuture + Send + Sync>;

/// A named, scheduled job.
#[derive(Clone)]
pub struct Job {
    /// Unique name: the `job_runs` key and the advisory lock key.
    pub name: String,
    pub schedule: Schedule,
    run: JobFn,
}

impl Job {
    pub fn new<F, Fut>(name: impl Into<String>, schedule: Schedule, run: F) -> Self
    where
        F: Fn(AppState) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = anyhow::Result<usize>> + Send + 'static,
    {
        Self { name: name.into(), schedule, run: Arc::new(move |state| Box::pin(run(state))) }
    }
}

impl std::fmt::Debug for Job {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Job").field("name", &self.name).field("schedule", &self.schedule).finish_non_exhaustive()
    }
}

const fn minutes(n: u64) -> Duration {
    Duration::from_secs(n * 60)
}

/// The jobs the API runs (see the table in the module docs).
pub fn registry() -> Vec<Job> {
    use crate::routes::{agent, households, plans, portfolio};
    vec![
        Job::new("agent-wakes", Schedule::Every(minutes(1)), |s: AppState| async move {
            agent::jobs::run_due_wakes(&s).await
        }),
        Job::new("mail-outbox", Schedule::Every(minutes(1)), |s: AppState| async move {
            crate::mail::deliver_pending(&s).await
        }),
        Job::new(
            "quotes",
            Schedule::MarketHours { open: minutes(15), closed: minutes(60) },
            |s: AppState| async move { crate::prices::refresh_quotes(&s).await },
        ),
        Job::new("price-alerts", Schedule::Every(minutes(5)), |s: AppState| async move {
            portfolio::jobs::check_alerts(&s).await
        }),
        Job::new("expirations", Schedule::Every(minutes(60)), |s: AppState| async move {
            households::jobs::expire_stale(&s).await
        }),
        Job::new("portfolio-snapshots", Schedule::DailyAt { hour: 23, minute: 30 }, |s: AppState| async move {
            portfolio::jobs::snapshot_all(&s).await
        }),
        Job::new("plan-promotion", Schedule::DailyAt { hour: 0, minute: 5 }, |s: AppState| async move {
            plans::jobs::promote_scheduled(&s).await
        }),
    ]
}

/// Names of the registered jobs, in schedule-table order.
pub fn job_names() -> Vec<String> {
    registry().into_iter().map(|j| j.name).collect()
}

/// Start the scheduler on the Tokio runtime. Returns immediately.
pub fn spawn(state: AppState) {
    spawn_with(state, registry(), TICK);
}

/// Start a scheduler for `jobs`, checking every `tick` (tests use fake jobs and a short tick).
pub fn spawn_with(state: AppState, jobs: Vec<Job>, tick: Duration) -> JoinHandle<()> {
    tokio::spawn(async move {
        tracing::info!(jobs = jobs.len(), "background scheduler started");
        let busy: Vec<Arc<AtomicBool>> = jobs.iter().map(|_| Arc::new(AtomicBool::new(false))).collect();
        let mut ticker = tokio::time::interval(tick);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            ticker.tick().await;
            for (job, busy) in jobs.iter().zip(&busy) {
                // Still running from an earlier tick: leave it alone.
                if busy.swap(true, Ordering::AcqRel) {
                    continue;
                }
                let (state, job, busy) = (state.clone(), job.clone(), busy.clone());
                tokio::spawn(async move {
                    let _idle = ClearOnDrop(busy);
                    log_outcome(&job.name, execute(&state, &job, false).await);
                });
            }
        }
    })
}

/// Marks a job idle again when its run task ends, however it ends.
struct ClearOnDrop(Arc<AtomicBool>);

impl Drop for ClearOnDrop {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn log_outcome(job: &str, outcome: anyhow::Result<RunOutcome>) {
    match outcome {
        Ok(RunOutcome::Ran(0)) => tracing::debug!(job, "job ran, nothing to do"),
        Ok(RunOutcome::Ran(count)) => tracing::info!(job, count, "job ran"),
        Ok(RunOutcome::Failed(error)) => tracing::error!(job, %error, "job failed"),
        Ok(RunOutcome::Locked) => tracing::debug!(job, "job locked by another instance, skipped"),
        Ok(RunOutcome::NotDue) => tracing::trace!(job, "job not due"),
        Err(e) => tracing::warn!(job, error = %format!("{e:#}"), "job scheduling failed"),
    }
}

/// Run a registered job now, whatever its schedule (still under its lock, still recorded).
pub async fn run_job_now(state: &AppState, name: &str) -> anyhow::Result<usize> {
    let job = registry().into_iter().find(|j| j.name == name).ok_or_else(|| anyhow::anyhow!("unknown job {name:?}"))?;
    run_now(state, &job).await
}

/// Run `job` now (see [`run_job_now`]); also for jobs outside the registry.
pub async fn run_now(state: &AppState, job: &Job) -> anyhow::Result<usize> {
    match execute(state, job, true).await? {
        RunOutcome::Ran(count) => Ok(count),
        RunOutcome::Failed(error) => Err(anyhow::anyhow!("job {} failed: {error}", job.name)),
        RunOutcome::Locked => Err(anyhow::anyhow!("job {} is running on another instance", job.name)),
        RunOutcome::NotDue => Ok(0),
    }
}

/// A registered job and its last run, for an admin status page.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobStatus {
    pub name: String,
    pub schedule: String,
    pub last_run_at: Option<DateTime<FixedOffset>>,
    /// `ok`, `error`, or `None` if it never ran.
    pub last_status: Option<String>,
    pub last_error: Option<String>,
    pub last_count: i32,
}

/// Every registered job with its schedule and its `job_runs` row.
pub async fn job_status(db: &DatabaseConnection) -> anyhow::Result<Vec<JobStatus>> {
    let jobs = registry();
    let names: Vec<String> = jobs.iter().map(|j| j.name.clone()).collect();
    let rows: HashMap<String, job_runs::Model> = job_runs::Entity::find()
        .filter(job_runs::Column::Name.is_in(names))
        .all(db)
        .await?
        .into_iter()
        .map(|r| (r.name.clone(), r))
        .collect();
    Ok(jobs
        .into_iter()
        .map(|job| {
            let row = rows.get(&job.name);
            JobStatus {
                schedule: job.schedule.describe(),
                last_run_at: row.and_then(|r| r.last_run_at),
                last_status: row.and_then(|r| r.last_status.clone()),
                last_error: row.and_then(|r| r.last_error.clone()),
                last_count: row.map_or(0, |r| r.last_count),
                name: job.name,
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn job_names_are_unique_and_kebab_case() {
        let names = job_names();
        assert_eq!(names.len(), 7);
        let mut sorted = names.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(sorted.len(), names.len());
        assert!(names.iter().all(|n| n.chars().all(|c| c.is_ascii_lowercase() || c == '-')));
    }
}
