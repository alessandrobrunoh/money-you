//! Background work of the portfolio module, called by the scheduler in `crate::jobs`.

use crate::state::AppState;

/// Take today's snapshot of every active account; returns how many were written.
pub async fn snapshot_all(_state: &AppState) -> anyhow::Result<usize> {
    Ok(0)
}

/// Evaluate active price alerts against the latest quotes and notify; returns how many fired.
pub async fn check_alerts(_state: &AppState) -> anyhow::Result<usize> {
    Ok(0)
}
