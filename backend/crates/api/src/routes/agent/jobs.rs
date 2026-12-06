//! Background work of the agent module, called by the scheduler in `crate::jobs`.

use crate::state::AppState;

/// Run every pending wake whose time has come; returns how many ran.
pub async fn run_due_wakes(_state: &AppState) -> anyhow::Result<usize> {
    Ok(0)
}
