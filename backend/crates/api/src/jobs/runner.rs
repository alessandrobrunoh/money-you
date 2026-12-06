//! Running one job: the cross-instance advisory lock, panic isolation and the `job_runs` bookkeeping.

use std::any::Any;

use chrono::{DateTime, Utc};
use entity::job_runs;
use sea_orm::{
    DatabaseConnection, EntityTrait, Set,
    sea_query::OnConflict,
    sqlx::{Postgres, pool::PoolConnection, query_scalar},
};

use super::{Job, schedule::LastRun};
use crate::state::AppState;

/// `last_error` is for humans: keep it short.
const MAX_ERROR_LEN: usize = 2000;

/// What happened when the scheduler (or an admin) asked a job to run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RunOutcome {
    /// It ran and processed this many items.
    Ran(usize),
    /// It returned an error or panicked (recorded in `job_runs`).
    Failed(String),
    /// Its schedule says not yet (another instance may just have run it).
    NotDue,
    /// Another connection (another API instance) holds the job's lock right now.
    Locked,
}

/// Run `job` if it is due (or unconditionally with `force`), under its advisory lock, and record the result.
/// Errors are only infrastructure failures (the database is unreachable); the job's own errors and panics are a
/// [`RunOutcome::Failed`].
pub async fn execute(state: &AppState, job: &Job, force: bool) -> anyhow::Result<RunOutcome> {
    if !force && !job.schedule.is_due(Utc::now(), last_run(&state.db, &job.name).await?.as_ref()) {
        return Ok(RunOutcome::NotDue);
    }
    let Some(lock) = JobLock::try_acquire(&state.db, &job.name).await? else {
        return Ok(RunOutcome::Locked);
    };
    let outcome = run_locked(state, job, force).await;
    lock.release().await;
    outcome
}

async fn run_locked(state: &AppState, job: &Job, force: bool) -> anyhow::Result<RunOutcome> {
    let started = Utc::now();
    // Re-check under the lock: another instance may have finished a run between our check and the lock.
    if !force && !job.schedule.is_due(started, last_run(&state.db, &job.name).await?.as_ref()) {
        return Ok(RunOutcome::NotDue);
    }
    // A separate task, so a panic in the job is caught here instead of unwinding through the scheduler.
    let outcome = match tokio::spawn((job.run)(state.clone())).await {
        Ok(Ok(count)) => RunOutcome::Ran(count),
        Ok(Err(e)) => RunOutcome::Failed(format!("{e:#}")),
        Err(e) if e.is_panic() => RunOutcome::Failed(format!("panicked: {}", panic_message(e.into_panic()))),
        Err(_) => RunOutcome::Failed("cancelled".into()),
    };
    record(&state.db, &job.name, started, &outcome).await?;
    Ok(outcome)
}

/// The previous run of `name` from `job_runs`, if any.
pub async fn last_run(db: &DatabaseConnection, name: &str) -> anyhow::Result<Option<LastRun>> {
    let row = job_runs::Entity::find_by_id(name.to_owned()).one(db).await?;
    Ok(row.and_then(|r| {
        r.last_run_at.map(|at| LastRun { at: at.with_timezone(&Utc), ok: r.last_status.as_deref() == Some("ok") })
    }))
}

/// Upsert the job's row with this run.
async fn record(
    db: &DatabaseConnection,
    name: &str,
    started: DateTime<Utc>,
    outcome: &RunOutcome,
) -> anyhow::Result<()> {
    let (status, error, count) = match outcome {
        RunOutcome::Ran(count) => ("ok", None, i32::try_from(*count).unwrap_or(i32::MAX)),
        RunOutcome::Failed(e) => ("error", Some(truncate(e)), 0),
        RunOutcome::NotDue | RunOutcome::Locked => return Ok(()),
    };
    job_runs::Entity::insert(job_runs::ActiveModel {
        name: Set(name.to_owned()),
        last_run_at: Set(Some(started.into())),
        last_status: Set(Some(status.into())),
        last_error: Set(error),
        last_count: Set(count),
        updated_at: Set(Utc::now().into()),
    })
    .on_conflict(
        OnConflict::column(job_runs::Column::Name)
            .update_columns([
                job_runs::Column::LastRunAt,
                job_runs::Column::LastStatus,
                job_runs::Column::LastError,
                job_runs::Column::LastCount,
                job_runs::Column::UpdatedAt,
            ])
            .to_owned(),
    )
    .exec_without_returning(db)
    .await?;
    Ok(())
}

fn truncate(message: &str) -> String {
    match message.char_indices().nth(MAX_ERROR_LEN) {
        Some((cut, _)) => format!("{}…", &message[..cut]),
        None => message.to_owned(),
    }
}

fn panic_message(payload: Box<dyn Any + Send>) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| (*s).to_owned())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".into())
}

/// A PostgreSQL session advisory lock on `hashtext(name)`, held on a dedicated pooled connection.
///
/// Session locks belong to the connection, so the connection must not go back to the pool still holding it: if
/// the unlock fails, or the guard is dropped without [`JobLock::release`] (the task was cancelled), the connection
/// is closed instead, which makes PostgreSQL release the lock.
struct JobLock {
    conn: Option<PoolConnection<Postgres>>,
    name: String,
}

impl JobLock {
    async fn try_acquire(db: &DatabaseConnection, name: &str) -> anyhow::Result<Option<Self>> {
        let mut conn = db.get_postgres_connection_pool().acquire().await?;
        let locked: bool = query_scalar("SELECT pg_try_advisory_lock(hashtext($1))")
            .bind(name.to_owned())
            .fetch_one(&mut *conn)
            .await?;
        Ok(locked.then(|| Self { conn: Some(conn), name: name.to_owned() }))
    }

    async fn release(mut self) {
        let Some(mut conn) = self.conn.take() else { return };
        let unlocked: Result<bool, _> =
            query_scalar("SELECT pg_advisory_unlock(hashtext($1))").bind(self.name.clone()).fetch_one(&mut *conn).await;
        if !matches!(unlocked, Ok(true)) {
            tracing::warn!(job = %self.name, result = ?unlocked, "advisory unlock failed, closing the connection");
            conn.close_on_drop();
        }
    }
}

impl Drop for JobLock {
    fn drop(&mut self) {
        if let Some(conn) = self.conn.as_mut() {
            conn.close_on_drop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_errors_are_truncated_on_a_char_boundary() {
        let long = "è".repeat(MAX_ERROR_LEN + 10);
        let short = truncate(&long);
        assert_eq!(short.chars().count(), MAX_ERROR_LEN + 1);
        assert_eq!(truncate("boom"), "boom");
    }

    #[test]
    fn panic_payloads_become_messages() {
        assert_eq!(panic_message(Box::new("static")), "static");
        assert_eq!(panic_message(Box::new(String::from("owned"))), "owned");
        assert_eq!(panic_message(Box::new(42)), "unknown panic");
    }
}
