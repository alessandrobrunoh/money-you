//! Background scheduler against the real database: bookkeeping in `job_runs`, the cross-instance advisory lock,
//! daily schedules, and isolation of failing jobs. Fake jobs get unique names so concurrent runs never collide.

mod common;

use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use api::jobs::{self, Job, RunOutcome, Schedule};
use chrono::Utc;
use common::TestApp;
use entity::job_runs;
use sea_orm::{
    DatabaseConnection, EntityTrait, Set,
    sqlx::{Postgres, pool::PoolConnection, query_scalar},
};
use uuid::Uuid;

fn unique(prefix: &str) -> String {
    format!("test-{prefix}-{}", Uuid::now_v7())
}

/// A job that counts its runs and reports `result` items.
fn counting_job(name: &str, schedule: Schedule, result: usize) -> (Job, Arc<AtomicUsize>) {
    let runs = Arc::new(AtomicUsize::new(0));
    let counter = runs.clone();
    let job = Job::new(name, schedule, move |_| {
        let counter = counter.clone();
        async move {
            counter.fetch_add(1, Ordering::SeqCst);
            Ok(result)
        }
    });
    (job, runs)
}

async fn row(db: &DatabaseConnection, name: &str) -> Option<job_runs::Model> {
    job_runs::Entity::find_by_id(name.to_owned()).one(db).await.unwrap()
}

/// Hold the job's advisory lock on another connection, as a second API instance would.
async fn hold_lock(db: &DatabaseConnection, name: &str) -> PoolConnection<Postgres> {
    let mut conn = db.get_postgres_connection_pool().acquire().await.unwrap();
    let locked: bool = query_scalar("SELECT pg_try_advisory_lock(hashtext($1))")
        .bind(name.to_owned())
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    assert!(locked);
    conn
}

async fn release_lock(mut conn: PoolConnection<Postgres>, name: &str) {
    let unlocked: bool = query_scalar("SELECT pg_advisory_unlock(hashtext($1))")
        .bind(name.to_owned())
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    assert!(unlocked);
}

#[tokio::test]
async fn a_due_job_runs_and_is_recorded() {
    let app = TestApp::new().await;
    let name = unique("fake");
    let (job, runs) = counting_job(&name, Schedule::Every(Duration::from_secs(60)), 3);

    let before = Utc::now();
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::Ran(3));
    let recorded = row(&app.db, &name).await.expect("job_runs row");
    assert_eq!(recorded.last_status.as_deref(), Some("ok"));
    assert_eq!(recorded.last_count, 3);
    assert_eq!(recorded.last_error, None);
    assert!(recorded.last_run_at.unwrap() >= before - chrono::Duration::seconds(1));

    // Within the interval it is not due again; forcing it still runs (and is recorded).
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::NotDue);
    assert_eq!(runs.load(Ordering::SeqCst), 1);
    assert_eq!(jobs::run_now(&app.state, &job).await.unwrap(), 3);
    assert_eq!(runs.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn a_job_locked_by_another_connection_is_skipped() {
    let app = TestApp::new().await;
    let name = unique("locked");
    let (job, runs) = counting_job(&name, Schedule::Every(Duration::ZERO), 1);

    let other_instance = hold_lock(&app.db, &name).await;
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::Locked);
    assert!(jobs::run_now(&app.state, &job).await.is_err());
    assert_eq!(runs.load(Ordering::SeqCst), 0);
    assert!(row(&app.db, &name).await.is_none());

    release_lock(other_instance, &name).await;
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::Ran(1));
    // The scheduler released its own lock: another connection can take it again.
    let again = hold_lock(&app.db, &name).await;
    release_lock(again, &name).await;
}

#[tokio::test]
async fn a_daily_job_runs_once_per_day_and_catches_up_once() {
    let app = TestApp::new().await;
    // 00:00 Europe/Rome has always passed today, so the job is due once.
    let daily = Schedule::DailyAt { hour: 0, minute: 0 };
    let name = unique("daily");
    let (job, runs) = counting_job(&name, daily, 0);
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::Ran(0));
    // A restart (a fresh scheduler) reads job_runs and does not run it again today.
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::NotDue);
    assert_eq!(runs.load(Ordering::SeqCst), 1);

    // Last run three days ago (the API was down): one catch-up run, not three.
    let late = unique("daily-late");
    let (job, runs) = counting_job(&late, daily, 0);
    let three_days_ago = Utc::now() - chrono::Duration::days(3);
    job_runs::Entity::insert(job_runs::ActiveModel {
        name: Set(late.clone()),
        last_run_at: Set(Some(three_days_ago.into())),
        last_status: Set(Some("ok".into())),
        last_error: Set(None),
        last_count: Set(0),
        updated_at: Set(three_days_ago.into()),
    })
    .exec_without_returning(&app.db)
    .await
    .unwrap();
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::Ran(0));
    assert_eq!(jobs::execute(&app.state, &job, false).await.unwrap(), RunOutcome::NotDue);
    assert_eq!(runs.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn failing_and_panicking_jobs_are_recorded_and_the_loop_goes_on() {
    let app = TestApp::new().await;
    let every_tick = Schedule::Every(Duration::ZERO);
    let failing = unique("failing");
    let panicking = unique("panicking");
    let healthy = unique("healthy");
    let (healthy_job, runs) = counting_job(&healthy, every_tick, 1);
    let jobs = vec![
        Job::new(&failing, every_tick, |_| async { anyhow::bail!("boom: feed unreachable") }),
        Job::new(&panicking, every_tick, |_| async {
            if true {
                panic!("kaboom");
            }
            Ok(0)
        }),
        healthy_job,
    ];

    let scheduler = jobs::spawn_with(app.state.clone(), jobs, Duration::from_millis(50));
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while runs.load(Ordering::SeqCst) < 3 && tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(!scheduler.is_finished(), "the scheduler loop stopped");
    scheduler.abort();
    assert!(runs.load(Ordering::SeqCst) >= 3, "the healthy job ran {} times", runs.load(Ordering::SeqCst));

    let failed = row(&app.db, &failing).await.expect("failing job recorded");
    assert_eq!(failed.last_status.as_deref(), Some("error"));
    assert!(failed.last_error.as_deref().unwrap_or_default().contains("boom"), "{failed:?}");
    assert_eq!(failed.last_count, 0);
    let panicked = row(&app.db, &panicking).await.expect("panicking job recorded");
    assert_eq!(panicked.last_status.as_deref(), Some("error"));
    assert!(panicked.last_error.as_deref().unwrap_or_default().contains("kaboom"), "{panicked:?}");
    assert_eq!(row(&app.db, &healthy).await.unwrap().last_status.as_deref(), Some("ok"));
}

#[tokio::test]
async fn every_registered_job_runs_on_demand() {
    // The test configuration has no price provider and no SMTP server: nothing leaves the machine.
    let app = TestApp::new().await;
    let names = jobs::job_names();
    assert_eq!(
        names,
        [
            "agent-wakes",
            "mail-outbox",
            "quotes",
            "price-alerts",
            "expirations",
            "portfolio-snapshots",
            "plan-promotion"
        ]
    );
    for name in &names {
        jobs::run_job_now(&app.state, name).await.unwrap_or_else(|e| panic!("{name}: {e:#}"));
    }
    assert!(jobs::run_job_now(&app.state, "no-such-job").await.is_err());

    let status = jobs::job_status(&app.db).await.unwrap();
    assert_eq!(status.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), names);
    for s in &status {
        assert_eq!(s.last_status.as_deref(), Some("ok"), "{s:?}");
        assert!(s.last_run_at.is_some());
    }
    let snapshots = status.iter().find(|s| s.name == "portfolio-snapshots").unwrap();
    assert_eq!(snapshots.schedule, "daily at 23:30 Europe/Rome");
    let json = serde_json::to_value(snapshots).unwrap();
    assert!(json.get("lastRunAt").is_some() && json.get("lastCount").is_some(), "{json}");
}
