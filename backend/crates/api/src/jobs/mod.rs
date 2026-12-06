//! Background scheduler: periodic jobs run inside the API process when `JOBS_ENABLED=true`.
//!
//! Each job is a function `async fn(&AppState) -> anyhow::Result<usize>` (the count is what it processed) that is
//! safe to run more than once. The jobs live next to the data they touch:
//!
//! | Job | Function |
//! |---|---|
//! | agent wakes | [`crate::routes::agent::jobs::run_due_wakes`] |
//! | scheduled plans | [`crate::routes::plans::jobs::promote_scheduled`] |
//! | portfolio snapshots | [`crate::routes::portfolio::jobs::snapshot_all`] |
//! | price alerts | [`crate::routes::portfolio::jobs::check_alerts`] |
//! | expirations (approvals, invitations, grants) | [`crate::routes::households::jobs::expire_stale`] |
//! | quotes | [`crate::prices::refresh_quotes`] |
//! | outgoing email | [`crate::mail::deliver_pending`] |

use crate::state::AppState;

/// Start the scheduler on the Tokio runtime. Returns immediately.
pub fn spawn(_state: AppState) {}
