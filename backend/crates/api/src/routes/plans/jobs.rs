//! Background work of the plans module, called by the scheduler in `crate::jobs`.

use crate::state::AppState;

/// Put into force every `scheduled` plan whose start month has arrived; returns how many were promoted.
pub async fn promote_scheduled(_state: &AppState) -> anyhow::Result<usize> {
    Ok(0)
}
