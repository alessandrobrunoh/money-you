//! Price feeds: providers that update `quotes` and `price_bars` (`PRICE_PROVIDER`).

use crate::state::AppState;

/// Refresh the latest quotes from the configured provider; returns how many instruments were updated.
pub async fn refresh_quotes(_state: &AppState) -> anyhow::Result<usize> {
    Ok(0)
}
