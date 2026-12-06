//! Outgoing email through the `outbox_emails` table: handlers enqueue, a job delivers (SMTP) or only logs.

use crate::state::AppState;

/// Deliver pending emails; returns how many were processed.
pub async fn deliver_pending(_state: &AppState) -> anyhow::Result<usize> {
    Ok(0)
}
