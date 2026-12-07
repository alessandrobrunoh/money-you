//! Plan versions (targets + items), approvals, the monthly run and rebalancing (docs/features/04-piani.md, D3).
//!
//! - A plan version is edited only while `draft`. Submitting collects one approval per holder of the account
//!   (owner, co-owner, guardian); the submitter signs on submit. When every holder has approved, the version becomes
//!   `active` (archiving the previous one) or `scheduled` when it starts in a future month.
//! - Scheduled versions are promoted lazily (every plan read of the account first activates the versions whose
//!   `effective_from` month has arrived) and by the daily job [`jobs::promote_scheduled`].
//! - Submitting records `submitted_by`/`submitted_at`; only the submitter can withdraw a pending version (versions
//!   submitted before this was tracked fall back to their creator).
//! - Targets (stock) and items (monthly flows) are separate sets (D3).

use std::collections::HashMap;

use axum::Router;
use chrono::{NaiveDate, Utc};
use entity::{account_grants, persons, plan_items, plan_versions};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait,
};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::json;
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

use crate::{
    authz::Role,
    domain::{month, valuation::money},
    error::{ApiError, ApiResult},
    state::AppState,
};

pub mod jobs;
mod lifecycle;
mod monthly;
mod rebalance;
mod versions;

pub fn router() -> Router<AppState> {
    Router::new()
        .merge(versions::router())
        .merge(lifecycle::router())
        .merge(monthly::router())
        .merge(rebalance::router())
}

pub const ITEM_KINDS: &[&str] = &["spending", "savings", "investment", "trading"];

/// 409 message when an operation needs the account's active plan.
const NO_ACTIVE_PLAN: &str = "Il conto non ha un piano attivo";

// ---------- shared DTOs ----------

/// A plan version without its targets and items.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlanSummary {
    pub id: Uuid,
    /// Progressive version number within the account (v1, v2…).
    #[schema(example = 3)]
    pub number: i32,
    #[schema(example = "Piano 2026")]
    pub name: String,
    pub note: Option<String>,
    /// `draft`, `pending_approval`, `scheduled`, `active`, `archived`, `rejected`, `withdrawn`.
    #[schema(example = "active")]
    pub status: String,
    /// Monthly amount the items share, in EUR.
    #[schema(example = 1000)]
    pub monthly_amount: Decimal,
    /// Off-target tolerance in percentage points (0–20).
    #[schema(example = 2)]
    pub tolerance_pts: Decimal,
    /// First month in force (`YYYY-MM-01`).
    pub effective_from: Option<NaiveDate>,
    /// Last day in force, once archived.
    pub effective_to: Option<NaiveDate>,
    pub based_on_id: Option<Uuid>,
    pub created_by: Option<Uuid>,
    pub created_at: chrono::DateTime<chrono::FixedOffset>,
    /// Who sent the version for approval (null for drafts and versions submitted before this was tracked).
    pub submitted_by: Option<Uuid>,
    pub submitted_at: Option<chrono::DateTime<chrono::FixedOffset>>,
}

impl From<&plan_versions::Model> for PlanSummary {
    fn from(p: &plan_versions::Model) -> Self {
        Self {
            id: p.id,
            number: p.number,
            name: p.name.clone(),
            note: p.note.clone(),
            status: p.status.clone(),
            monthly_amount: p.monthly_amount,
            tolerance_pts: p.tolerance_pts,
            effective_from: p.effective_from,
            effective_to: p.effective_to,
            based_on_id: p.based_on_id,
            created_by: p.created_by,
            created_at: p.created_at,
            submitted_by: p.submitted_by,
            submitted_at: p.submitted_at,
        }
    }
}

/// A monthly flow of a plan version.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanItem)]
pub struct ItemDto {
    pub id: Uuid,
    /// `spending`, `savings`, `investment`, `trading`.
    #[schema(example = "investment")]
    pub kind: String,
    #[schema(example = "FTSE All-World")]
    pub label: String,
    pub category_id: Option<Uuid>,
    pub instrument_id: Option<Uuid>,
    pub platform_id: Option<Uuid>,
    pub pct: Option<Decimal>,
    pub amount: Option<Decimal>,
    /// The monthly amount this item stands for: `amount`, or `monthlyAmount × pct / 100`.
    pub resolved_amount: Decimal,
    /// Day of the month of the automatic investment plan (1–28).
    pub pac_day: Option<i32>,
    pub sort: i32,
}

impl ItemDto {
    pub fn new(item: &plan_items::Model, monthly_amount: Decimal) -> Self {
        Self {
            id: item.id,
            kind: item.kind.clone(),
            label: item.label.clone(),
            category_id: item.category_id,
            instrument_id: item.instrument_id,
            platform_id: item.platform_id,
            pct: item.pct,
            amount: item.amount,
            resolved_amount: resolved_amount(item.pct, item.amount, monthly_amount),
            pac_day: item.pac_day,
            sort: item.sort,
        }
    }
}

// ---------- shared helpers ----------

/// `amount` when fixed, else `monthly × pct / 100`, rounded to cents.
pub fn resolved_amount(pct: Option<Decimal>, amount: Option<Decimal>, monthly: Decimal) -> Decimal {
    money(match (amount, pct) {
        (Some(a), _) => a,
        (None, Some(p)) => monthly * p / Decimal::ONE_HUNDRED,
        (None, None) => Decimal::ZERO,
    })
}

/// 422 with a `{ field: [{ code, message }] }` body, like `validator` produces: `code` is a stable snake_case key,
/// `message` the Italian text shown to the user.
pub fn invalid(field: &str, code: &str, message: impl Into<String>) -> ApiError {
    ApiError::Validation(json!({ field: [{ "code": code, "message": message.into() }] }))
}

/// Distinguish "absent" (`None`) from "null" (`Some(None)`) in PATCH bodies.
pub fn double_option<'de, T: Deserialize<'de>, D: Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// A plan version of this account, or 404.
pub async fn find_plan(db: &impl ConnectionTrait, account_id: Uuid, plan_id: Uuid) -> ApiResult<plan_versions::Model> {
    plan_versions::Entity::find_by_id(plan_id)
        .filter(plan_versions::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("plan"))
}

/// 409 unless the version is in `status`.
pub fn require_status(plan: &plan_versions::Model, status: &str) -> ApiResult<()> {
    if plan.status == status {
        return Ok(());
    }
    let now = status_label(&plan.status);
    Err(ApiError::Conflict(match status {
        "draft" => format!("Il piano è {now}: si possono modificare solo le bozze"),
        "pending_approval" => format!("Il piano è {now}: non è in attesa di approvazione"),
        other => format!("Il piano è {now}, non {}", status_label(other)),
    }))
}

/// Italian label of a plan status, as it reads after "Il piano è …".
fn status_label(status: &str) -> &str {
    match status {
        "draft" => "in bozza",
        "pending_approval" => "in attesa di approvazione",
        "scheduled" => "programmato",
        "active" => "attivo",
        "archived" => "archiviato",
        "rejected" => "rifiutato",
        "withdrawn" => "ritirato",
        other => other,
    }
}

pub async fn active_plan(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Option<plan_versions::Model>> {
    Ok(plan_versions::Entity::find()
        .filter(plan_versions::Column::AccountId.eq(account_id))
        .filter(plan_versions::Column::Status.eq("active"))
        .one(db)
        .await?)
}

pub async fn load_items(db: &impl ConnectionTrait, plan_id: Uuid) -> ApiResult<Vec<plan_items::Model>> {
    Ok(plan_items::Entity::find()
        .filter(plan_items::Column::PlanVersionId.eq(plan_id))
        .order_by_asc(plan_items::Column::Sort)
        .order_by_asc(plan_items::Column::Id)
        .all(db)
        .await?)
}

/// The people who must approve a plan: persons with a live owner, co-owner or guardian grant on the account.
pub async fn holders(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Vec<persons::Model>> {
    let now = Utc::now();
    let ids: Vec<Uuid> = account_grants::Entity::find()
        .filter(account_grants::Column::AccountId.eq(account_id))
        .filter(account_grants::Column::Status.eq("active"))
        .all(db)
        .await?
        .into_iter()
        .filter(|g| g.expires_at.is_none_or(|at| at > now))
        .filter(|g| Role::parse(&g.role).is_some_and(Role::is_holder))
        .map(|g| g.person_id)
        .collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(persons::Entity::find()
        .filter(persons::Column::Id.is_in(ids))
        .order_by_asc(persons::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn persons_by_id(db: &impl ConnectionTrait, ids: Vec<Uuid>) -> ApiResult<HashMap<Uuid, persons::Model>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    Ok(persons::Entity::find()
        .filter(persons::Column::Id.is_in(ids))
        .all(db)
        .await?
        .into_iter()
        .map(|p| (p.id, p))
        .collect())
}

/// Put an approved version into force: `scheduled` when it starts in a future month, else `active` now (the previous
/// active version is archived). Any other scheduled version is superseded (archived): the latest decision wins.
pub async fn put_in_force(db: &impl ConnectionTrait, plan: plan_versions::Model) -> ApiResult<plan_versions::Model> {
    let current = month::current();
    let from = plan.effective_from.map(month::start_of).unwrap_or(current);

    let others = plan_versions::Entity::find()
        .filter(plan_versions::Column::AccountId.eq(plan.account_id))
        .filter(plan_versions::Column::Id.ne(plan.id))
        .filter(plan_versions::Column::Status.is_in(["scheduled", "active"]))
        .all(db)
        .await?;
    for other in others {
        let is_active = other.status == "active";
        if is_active && from > current {
            continue;
        }
        let mut am = other.into_active_model();
        am.status = Set("archived".into());
        if is_active {
            am.effective_to = Set(Some(Utc::now().date_naive()));
        }
        am.update(db).await?;
    }

    let mut am = plan.into_active_model();
    am.status = Set(if from > current { "scheduled" } else { "active" }.into());
    am.effective_from = Set(Some(from));
    Ok(am.update(db).await?)
}

/// Activate scheduled versions whose start month has arrived (the newest one wins). Returns whether a version was
/// put into force. Safe to call concurrently: the due rows are locked, so a second caller finds nothing to do.
pub async fn promote_due(state: &AppState, account_id: Uuid) -> ApiResult<bool> {
    let current = month::current();
    let due_query = || {
        plan_versions::Entity::find()
            .filter(plan_versions::Column::AccountId.eq(account_id))
            .filter(plan_versions::Column::Status.eq("scheduled"))
            .filter(plan_versions::Column::EffectiveFrom.lte(current))
            .order_by_desc(plan_versions::Column::Number)
    };
    // Cheap check outside a transaction: most reads have nothing to promote.
    if due_query().one(&state.db).await?.is_none() {
        return Ok(false);
    }
    let txn = state.db.begin().await?;
    let due = due_query().lock_exclusive().all(&txn).await?;
    let Some((newest, older)) = due.split_first() else {
        return Ok(false);
    };
    let from = newest.effective_from.unwrap_or(current);
    if let Some(active) = active_plan(&txn, account_id).await? {
        let mut am = active.into_active_model();
        am.status = Set("archived".into());
        am.effective_to = Set(from.pred_opt());
        am.update(&txn).await?;
    }
    for plan in older {
        let mut am = plan.clone().into_active_model();
        am.status = Set("archived".into());
        am.update(&txn).await?;
    }
    let mut am = newest.clone().into_active_model();
    am.status = Set("active".into());
    am.update(&txn).await?;
    crate::audit::Event {
        household_id: account_household(&txn, account_id).await?,
        account_id: Some(account_id),
        actor: crate::audit::Actor::System,
        action: "plan.activated",
        subject_id: Some(newest.id),
        before: None,
        after: Some(json!({ "number": newest.number, "effectiveFrom": from })),
    }
    .record(&txn)
    .await?;
    txn.commit().await?;
    Ok(true)
}

async fn account_household(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Uuid> {
    Ok(entity::accounts::Entity::find_by_id(account_id)
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("account"))?
        .household_id)
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(
            versions::list,
            versions::create,
            versions::detail,
            versions::update,
            versions::remove,
            versions::put_targets,
            versions::put_items,
            versions::diff,
            lifecycle::submit,
            lifecycle::approve,
            lifecycle::reject,
            lifecycle::withdraw,
            monthly::list,
            monthly::current,
            monthly::by_key,
            monthly::add_item,
            monthly::update_item,
            monthly::skip_remaining,
            monthly::close,
            rebalance::preview,
            rebalance::apply,
        ),
        components(schemas(
            PlanSummary,
            ItemDto,
            crate::domain::valuation::Allocation,
            crate::domain::valuation::CategoryAllocation,
            versions::PlanListItem,
            versions::ApprovalsSummary,
            versions::TargetDto,
            versions::ApprovalDto,
            versions::PlanDetail,
            versions::CreatePlan,
            versions::UpdatePlan,
            versions::TargetInput,
            versions::PutTargets,
            versions::ItemInput,
            versions::PutItems,
            versions::TargetChange,
            versions::ItemChange,
            versions::PlanDiff,
            lifecycle::DecisionBody,
            monthly::RunItemDto,
            monthly::Progress,
            monthly::RunDto,
            monthly::RunSummaryDto,
            monthly::UpdateItem,
            monthly::NewItem,
            crate::domain::rebalance::Mode,
            rebalance::RebalanceRequest,
            rebalance::CategoryMove,
            rebalance::Move,
            rebalance::Preview,
            rebalance::Applied,
        ))
    )]
    struct Doc;
    Doc::openapi()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    #[test]
    fn item_amounts_resolve() {
        assert_eq!(resolved_amount(Some(dec!(44)), None, dec!(1000)), dec!(440));
        assert_eq!(resolved_amount(None, Some(dec!(25.5)), dec!(1000)), dec!(25.5));
        assert_eq!(resolved_amount(Some(dec!(33.3333)), None, dec!(100)), dec!(33.33));
    }

    #[test]
    fn status_conflicts_read_in_italian() {
        let plan = |status: &str| plan_versions::Model {
            id: Uuid::nil(),
            account_id: Uuid::nil(),
            number: 1,
            name: "Piano".into(),
            note: None,
            status: status.into(),
            monthly_amount: dec!(1000),
            tolerance_pts: dec!(2),
            effective_from: None,
            effective_to: None,
            based_on_id: None,
            created_by: None,
            created_at: Utc::now().into(),
            submitted_by: None,
            submitted_at: None,
        };
        assert!(require_status(&plan("draft"), "draft").is_ok());
        let message = |status: &str, expected: &str| require_status(&plan(status), expected).unwrap_err().to_string();
        assert_eq!(message("active", "draft"), "Il piano è attivo: si possono modificare solo le bozze");
        assert_eq!(message("draft", "pending_approval"), "Il piano è in bozza: non è in attesa di approvazione");
    }
}
