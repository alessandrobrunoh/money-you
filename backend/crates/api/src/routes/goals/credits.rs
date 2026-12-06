//! Goals credited by the monthly run (D2 "versare = registrare", D6): marking a "Piano del mese" item done credits
//! every goal funded by its plan item, and un-doing it takes the credit back.
//!
//! - Each goal gets the monthly amount its funding sources earmark on that plan item. When the sources earmark more
//!   than the item's amount, the amount is split in proportion to the sources (cents preserved on the last goal).
//! - Every contribution carries its `monthly_run_item_id`, so an item credits each goal at most once (unique index
//!   on `(monthly_run_item_id, goal_id)`): done/undo/redo is idempotent even when two requests race.

use std::collections::HashMap;

use chrono::{NaiveDate, Utc};
use entity::{goal_contributions, goal_funding_sources, goals, monthly_run_items};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DatabaseTransaction, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder,
    QuerySelect, Set, sea_query::OnConflict,
};
use serde_json::json;
use uuid::Uuid;

use super::achieved_at;
use crate::{audit, authz::AccountCtx, domain::valuation::money, error::ApiResult};

/// One goal's share of a done item.
#[derive(Debug, Clone, PartialEq)]
pub struct Credit {
    pub goal_id: Uuid,
    pub amount: Decimal,
}

/// Split a done item among the goals it funds. `sources` are `(goal, monthly amount)` in a stable order (a goal may
/// appear more than once). Each goal gets its earmarked amount; when the sources exceed the item, every goal is
/// scaled down proportionally so the credits add up to the item amount exactly.
pub fn split_credit(item_amount: Decimal, sources: &[(Uuid, Decimal)]) -> Vec<Credit> {
    let mut per_goal: Vec<(Uuid, Decimal)> = Vec::new();
    for (goal, monthly) in sources {
        if *monthly <= Decimal::ZERO {
            continue;
        }
        match per_goal.iter_mut().find(|(g, _)| g == goal) {
            Some((_, total)) => *total += *monthly,
            None => per_goal.push((*goal, *monthly)),
        }
    }
    let earmarked: Decimal = per_goal.iter().map(|(_, m)| *m).sum();
    if item_amount <= Decimal::ZERO || earmarked <= Decimal::ZERO {
        return Vec::new();
    }
    let mut credits: Vec<Credit> = if earmarked <= item_amount {
        per_goal.into_iter().map(|(goal_id, m)| Credit { goal_id, amount: money(m) }).collect()
    } else {
        let mut out: Vec<Credit> = per_goal
            .iter()
            .map(|(goal_id, m)| Credit { goal_id: *goal_id, amount: money(item_amount * *m / earmarked) })
            .collect();
        let assigned: Decimal = out.iter().map(|c| c.amount).sum();
        if let Some(last) = out.last_mut() {
            last.amount += money(item_amount) - assigned;
        }
        out
    };
    credits.retain(|c| c.amount > Decimal::ZERO);
    credits
}

/// Contributions created by a monthly run item on this account's goals.
async fn contributions_of(
    db: &DatabaseTransaction,
    account_id: Uuid,
    item_id: Uuid,
) -> ApiResult<Vec<goal_contributions::Model>> {
    let goal_ids: Vec<Uuid> = goals::Entity::find()
        .select_only()
        .column(goals::Column::Id)
        .filter(goals::Column::AccountId.eq(account_id))
        .into_tuple()
        .all(db)
        .await?;
    if goal_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(goal_contributions::Entity::find()
        .filter(goal_contributions::Column::GoalId.is_in(goal_ids))
        .filter(goal_contributions::Column::MonthlyRunItemId.eq(item_id))
        .order_by_asc(goal_contributions::Column::CreatedAt)
        .all(db)
        .await?)
}

/// Credit the goals funded by a done item's plan item; returns the goals credited. Idempotent: an item that already
/// credited its goals is left alone.
pub async fn credit_run_item(
    db: &DatabaseTransaction,
    ctx: &AccountCtx,
    item: &monthly_run_items::Model,
    month: NaiveDate,
) -> ApiResult<Vec<Uuid>> {
    let Some(plan_item_id) = item.plan_item_id else {
        return Ok(Vec::new());
    };
    let existing = contributions_of(db, ctx.account_id(), item.id).await?;
    if !existing.is_empty() {
        return Ok(existing.into_iter().map(|c| c.goal_id).collect());
    }
    let live_goals: HashMap<Uuid, goals::Model> = goals::Entity::find()
        .filter(goals::Column::AccountId.eq(ctx.account_id()))
        .filter(goals::Column::ArchivedAt.is_null())
        .all(db)
        .await?
        .into_iter()
        .map(|g| (g.id, g))
        .collect();
    if live_goals.is_empty() {
        return Ok(Vec::new());
    }
    let sources: Vec<(Uuid, Decimal)> = goal_funding_sources::Entity::find()
        .filter(goal_funding_sources::Column::PlanItemId.eq(plan_item_id))
        .filter(goal_funding_sources::Column::GoalId.is_in(live_goals.keys().copied().collect::<Vec<_>>()))
        .order_by_asc(goal_funding_sources::Column::Id)
        .all(db)
        .await?
        .into_iter()
        .map(|s| (s.goal_id, s.monthly_amount))
        .collect();
    let credits = split_credit(item.amount, &sources);

    let day = Utc::now().date_naive();
    let note = format!("Piano del mese {} · {}", month.format("%m/%Y"), item.label);
    let mut credited = Vec::with_capacity(credits.len());
    for credit in &credits {
        let goal = goals::Entity::find_by_id(credit.goal_id).lock_exclusive().one(db).await?;
        let Some(goal) = goal else { continue };
        let inserted = goal_contributions::Entity::insert(goal_contributions::ActiveModel {
            id: Set(Uuid::now_v7()),
            goal_id: Set(goal.id),
            day: Set(day),
            amount: Set(credit.amount),
            note: Set(Some(note.clone())),
            created_by: Set(Some(ctx.person_id())),
            created_at: Set(Utc::now().into()),
            monthly_run_item_id: Set(Some(item.id)),
        })
        .on_conflict(
            OnConflict::columns([goal_contributions::Column::MonthlyRunItemId, goal_contributions::Column::GoalId])
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(db)
        .await?;
        if inserted == 0 {
            // A concurrent request credited this goal for the item first.
            credited.push(goal.id);
            continue;
        }
        let saved = goal.saved_amount + credit.amount;
        let achieved = achieved_at(&goal, saved, goal.target_amount);
        let just_reached = goal.achieved_at.is_none() && achieved.is_some();
        let mut am = goal.into_active_model();
        am.saved_amount = Set(saved);
        am.achieved_at = Set(achieved);
        let goal = am.update(db).await?;
        audit::Event::on(ctx, "goal.contribution_added", Some(goal.id))
            .after(json!({ "amount": credit.amount, "savedAmount": saved, "monthlyRunItemId": item.id }))
            .record(db)
            .await?;
        if just_reached {
            audit::Event::on(ctx, "goal.achieved", Some(goal.id)).after(&goal).record(db).await?;
        }
        credited.push(goal.id);
    }
    Ok(credited)
}

/// Take back what a monthly run item credited: delete its contributions and lower each goal's saved amount
/// (never below zero), clearing `achieved_at` when the goal falls under its target. Returns the rows removed.
pub async fn uncredit_run_item(db: &DatabaseTransaction, ctx: &AccountCtx, item_id: Uuid) -> ApiResult<usize> {
    let rows = contributions_of(db, ctx.account_id(), item_id).await?;
    for c in &rows {
        goal_contributions::Entity::delete_by_id(c.id).exec(db).await?;
        let Some(goal) = goals::Entity::find_by_id(c.goal_id).lock_exclusive().one(db).await? else {
            continue;
        };
        let saved = (goal.saved_amount - c.amount).max(Decimal::ZERO);
        let achieved = achieved_at(&goal, saved, goal.target_amount);
        let mut am = goal.into_active_model();
        am.saved_amount = Set(saved);
        am.achieved_at = Set(achieved);
        let goal = am.update(db).await?;
        audit::Event::on(ctx, "goal.contribution_removed", Some(goal.id))
            .before(json!({ "amount": c.amount, "monthlyRunItemId": item_id }))
            .after(json!({ "savedAmount": saved }))
            .record(db)
            .await?;
    }
    Ok(rows.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    #[test]
    fn each_goal_gets_its_earmark_when_the_item_covers_it() {
        let (a, b) = (Uuid::now_v7(), Uuid::now_v7());
        let credits = split_credit(dec!(440), &[(a, dec!(100)), (b, dec!(50)), (a, dec!(20))]);
        assert_eq!(credits, vec![Credit { goal_id: a, amount: dec!(120) }, Credit { goal_id: b, amount: dec!(50) }]);
    }

    #[test]
    fn earmarks_above_the_item_are_scaled_and_keep_the_cents() {
        let (a, b, c) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let credits = split_credit(dec!(100), &[(a, dec!(100)), (b, dec!(100)), (c, dec!(100))]);
        let amounts: Vec<Decimal> = credits.iter().map(|c| c.amount).collect();
        assert_eq!(amounts, vec![dec!(33.33), dec!(33.33), dec!(33.34)]);
        assert!(split_credit(dec!(-50), &[(a, dec!(10))]).is_empty());
        assert!(split_credit(dec!(50), &[(a, dec!(0))]).is_empty());
    }
}
