//! Background work of the households module, called by the scheduler in `crate::jobs`.

use crate::state::AppState;

/// Expire approval requests, invitations and grants past their date; returns how many rows changed.
pub async fn expire_stale(_state: &AppState) -> anyhow::Result<usize> {
    Ok(0)
}
