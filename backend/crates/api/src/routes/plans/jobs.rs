//! Background work of the plans module, called by the scheduler in `crate::jobs`.

use std::collections::BTreeSet;

use entity::plan_versions;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use uuid::Uuid;

use super::promote_due;
use crate::{domain::month, state::AppState};

/// Put into force every `scheduled` plan whose start month has arrived; returns how many accounts got a new
/// active version. Reuses the lazy promotion of the plan reads, so running it twice changes nothing.
pub async fn promote_scheduled(state: &AppState) -> anyhow::Result<usize> {
    let accounts: BTreeSet<Uuid> = plan_versions::Entity::find()
        .select_only()
        .column(plan_versions::Column::AccountId)
        .filter(plan_versions::Column::Status.eq("scheduled"))
        .filter(plan_versions::Column::EffectiveFrom.lte(month::current()))
        .into_tuple::<Uuid>()
        .all(&state.db)
        .await?
        .into_iter()
        .collect();
    let mut promoted = 0;
    for account_id in accounts {
        match promote_due(state, account_id).await {
            Ok(true) => promoted += 1,
            Ok(false) => {}
            Err(e) => tracing::warn!(%account_id, error = %e, "scheduled plan promotion failed"),
        }
    }
    Ok(promoted)
}
