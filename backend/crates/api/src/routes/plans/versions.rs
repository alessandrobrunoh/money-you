//! Plan versions: list, drafts (create, edit, targets, items, delete), detail and diff.

use std::collections::{HashMap, HashSet};

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, put},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{allocation_targets, asset_categories, instruments, plan_approvals, plan_items, plan_versions, platforms};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    ITEM_KINDS, ItemDto, PlanSummary, active_plan, double_option, find_plan, invalid, load_items, persons_by_id,
    promote_due, require_status, resolved_amount,
};
use crate::{
    audit,
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    domain::{
        format as fmt, month,
        valuation::{self, Allocation, money},
    },
    error::ApiResult,
    routes::{catalog::visible_to, households::PersonRef},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/plans", get(list).post(create))
        .route("/accounts/{account_id}/plans/{plan_id}", get(detail).patch(update).delete(remove))
        .route("/accounts/{account_id}/plans/{plan_id}/targets", put(put_targets))
        .route("/accounts/{account_id}/plans/{plan_id}/items", put(put_items))
        .route("/accounts/{account_id}/plans/{plan_id}/diff", get(diff))
}

const MAX_AMOUNT: Decimal = Decimal::from_parts(1_000_000_000, 0, 0, false, 0);
const MAX_TOLERANCE: Decimal = Decimal::from_parts(20, 0, 0, false, 0);

// ---------- DTOs ----------

/// A version in the account's plan history, with its item count and total.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlanListItem {
    #[serde(flatten)]
    pub plan: PlanSummary,
    pub item_count: usize,
    /// Σ resolved item amounts.
    pub items_total: Decimal,
    /// Who sent the version for approval (`submittedBy`), with their name.
    pub submitter: Option<PersonRef>,
    /// Who created the draft (`createdBy`), with their name: the proposer of versions submitted before
    /// `submittedBy` was tracked.
    pub creator: Option<PersonRef>,
    /// When the last holder approved, for versions that went into force (`scheduled`, `active`, `archived`).
    pub approved_at: Option<DateTime<FixedOffset>>,
    /// When the last holder rejected it (`rejected`).
    pub rejected_at: Option<DateTime<FixedOffset>>,
    /// The holders' signatures at a glance, so the list needs no detail call per version.
    pub approvals: ApprovalsSummary,
}

/// The approvals of a version at a glance: who signed, who has yet to, and whether the caller must act.
#[derive(Debug, Default, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanApprovalsSummary)]
pub struct ApprovalsSummary {
    pub approved: Vec<PersonRef>,
    pub pending: Vec<PersonRef>,
    pub rejected: Vec<PersonRef>,
    /// Holders asked to sign (0 for drafts).
    pub total: usize,
    /// The caller's signature is awaited: the version is `pending_approval`, their decision is still `pending` and
    /// they may approve plans on the account.
    pub awaiting_me: bool,
}

/// The target of one asset category (stock allocation).
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanTarget)]
pub struct TargetDto {
    pub category_id: Uuid,
    #[schema(example = "equity")]
    pub key: String,
    #[schema(example = "Azioni")]
    pub label: String,
    #[schema(example = "#3B82F6")]
    pub color: String,
    /// `None` until the draft's targets are set.
    pub target_pct: Option<Decimal>,
}

/// One holder's decision on a submitted version.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanApproval)]
pub struct ApprovalDto {
    pub person_id: Uuid,
    pub display_name: String,
    pub initials: String,
    /// `pending`, `approved`, `rejected`.
    #[schema(example = "approved")]
    pub decision: String,
    /// How the signer was verified (`password`).
    pub method: Option<String>,
    pub comment: Option<String>,
    pub decided_at: Option<DateTime<FixedOffset>>,
}

/// A plan version with targets, items, approvals and, when active, live adherence.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlanDetail {
    #[serde(flatten)]
    pub plan: PlanSummary,
    pub targets: Vec<TargetDto>,
    pub targets_total: Decimal,
    pub items: Vec<ItemDto>,
    /// Σ resolved item amounts.
    pub items_total: Decimal,
    /// `monthlyAmount − itemsTotal`.
    pub unallocated: Decimal,
    /// Who sent the version for approval (`submittedBy`), with their name; they need not be among the approvers.
    pub submitter: Option<PersonRef>,
    pub approvals: Vec<ApprovalDto>,
    pub approved_count: usize,
    /// Live allocation against this version's targets; only for the active version (and with `balance.view`).
    pub adherence: Option<Allocation>,
}

/// A new draft, empty or copied from another version.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreatePlan {
    /// Defaults to the base version's name, else `Piano v{number}`.
    #[validate(length(min = 1, max = 80))]
    #[schema(min_length = 1, max_length = 80)]
    pub name: Option<String>,
    #[validate(length(max = 2000))]
    #[schema(max_length = 2000)]
    pub note: Option<String>,
    /// EUR, 0–1,000,000,000; defaults to the base version's amount, else 0.
    pub monthly_amount: Option<Decimal>,
    /// Percentage points, 0–20; defaults to the base version's, else 2.
    pub tolerance_pts: Option<Decimal>,
    /// `YYYY-MM` (or a date, normalised to day 1).
    #[schema(example = "2027-01")]
    pub effective_from: Option<String>,
    /// Copy targets and items from this version ("Duplica come bozza").
    pub based_on_id: Option<Uuid>,
}

/// Draft changes; absent fields are kept, `null` clears `note` and `effectiveFrom`.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePlan {
    #[validate(length(min = 1, max = 80))]
    #[schema(min_length = 1, max_length = 80)]
    pub name: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<String>)]
    pub note: Option<Option<String>>,
    /// EUR, 0–1,000,000,000; the items must still fit.
    pub monthly_amount: Option<Decimal>,
    /// Percentage points, 0–20.
    pub tolerance_pts: Option<Decimal>,
    /// `YYYY-MM`.
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<String>, example = "2027-01")]
    pub effective_from: Option<Option<String>>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanTargetInput)]
pub struct TargetInput {
    pub category_id: Uuid,
    /// Percentage points, 0–100, at most 4 decimals.
    #[schema(example = 60)]
    pub target_pct: Decimal,
}

/// Every category of the account, once, summing to 100.
#[derive(Debug, Deserialize, ToSchema)]
#[schema(as = PutPlanTargets)]
pub struct PutTargets {
    pub targets: Vec<TargetInput>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanItemInput)]
pub struct ItemInput {
    /// Keep an existing item (and the goal funding sources that point to it) instead of creating a new one.
    pub id: Option<Uuid>,
    /// `spending`, `savings`, `investment`, `trading`.
    #[schema(example = "investment")]
    pub kind: String,
    #[validate(length(min = 1, max = 120))]
    #[schema(min_length = 1, max_length = 120)]
    pub label: String,
    pub category_id: Option<Uuid>,
    pub instrument_id: Option<Uuid>,
    pub platform_id: Option<Uuid>,
    /// Share of the monthly amount, in percentage points. Exactly one of `pct` and `amount`.
    pub pct: Option<Decimal>,
    /// Fixed monthly amount in EUR.
    pub amount: Option<Decimal>,
    #[validate(range(min = 1, max = 28))]
    #[schema(minimum = 1, maximum = 28)]
    pub pac_day: Option<i32>,
}

/// The draft's full item list (at most 100), in display order.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[schema(as = PutPlanItems)]
pub struct PutItems {
    #[validate(nested)]
    pub items: Vec<ItemInput>,
}

const MAX_ITEMS: usize = 100;

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct DiffQuery {
    /// Version to compare against (default: the active one).
    pub against: Option<Uuid>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanTargetChange)]
pub struct TargetChange {
    pub category_id: Uuid,
    pub key: String,
    pub label: String,
    pub before: Option<Decimal>,
    pub after: Option<Decimal>,
    pub delta_pts: Decimal,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PlanItemChange)]
pub struct ItemChange {
    pub before: ItemDto,
    pub after: ItemDto,
    /// Changed fields: `label`, `kind`, `categoryId`, `instrumentId`, `platformId`, `pct`, `amount`, `pacDay`.
    #[schema(value_type = Vec<String>, example = json!(["label", "pct"]))]
    pub fields: Vec<&'static str>,
    pub amount_delta: Decimal,
}

/// Changes of a version against another one.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlanDiff {
    pub plan: PlanSummary,
    /// `None` when there is nothing to compare against (no active plan).
    pub against: Option<PlanSummary>,
    pub monthly_amount_before: Option<Decimal>,
    pub monthly_amount_after: Decimal,
    pub targets: Vec<TargetChange>,
    pub added: Vec<ItemDto>,
    pub removed: Vec<ItemDto>,
    pub changed: Vec<ItemChange>,
}

// ---------- handlers ----------

/// The account's plan versions, newest first. Scheduled versions whose month has arrived are activated first.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/plans",
    operation_id = "listPlans",
    tag = "plans",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Versioni del piano, dalla più recente", body = Vec<PlanListItem>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<PlanListItem>>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    promote_due(&state, account_id).await?;
    let plans = plan_versions::Entity::find()
        .filter(plan_versions::Column::AccountId.eq(account_id))
        .order_by_desc(plan_versions::Column::Number)
        .all(&state.db)
        .await?;
    let ids: Vec<Uuid> = plans.iter().map(|p| p.id).collect();
    let mut items: HashMap<Uuid, Vec<plan_items::Model>> = HashMap::new();
    let mut approvals: HashMap<Uuid, Vec<plan_approvals::Model>> = HashMap::new();
    if !ids.is_empty() {
        for item in plan_items::Entity::find()
            .filter(plan_items::Column::PlanVersionId.is_in(ids.clone()))
            .all(&state.db)
            .await?
        {
            items.entry(item.plan_version_id).or_default().push(item);
        }
        for a in plan_approvals::Entity::find()
            .filter(plan_approvals::Column::PlanVersionId.is_in(ids))
            .order_by_asc(plan_approvals::Column::Id)
            .all(&state.db)
            .await?
        {
            approvals.entry(a.plan_version_id).or_default().push(a);
        }
    }
    let person_ids: HashSet<Uuid> = approvals
        .values()
        .flatten()
        .map(|a| a.person_id)
        .chain(plans.iter().filter_map(|p| p.submitted_by))
        .chain(plans.iter().filter_map(|p| p.created_by))
        .collect();
    let people = persons_by_id(&state.db, person_ids.into_iter().collect()).await?;
    let person = |id: Uuid| people.get(&id).map(PersonRef::from);
    Ok(Json(
        plans
            .iter()
            .map(|p| {
                let own = items.get(&p.id).map(Vec::as_slice).unwrap_or_default();
                let signs = approvals.get(&p.id).map(Vec::as_slice).unwrap_or_default();
                let with = |decision: &str| -> Vec<PersonRef> {
                    signs.iter().filter(|a| a.decision == decision).filter_map(|a| person(a.person_id)).collect()
                };
                let awaiting_me = p.status == "pending_approval"
                    && ctx.can(Permission::PlanApprove)
                    && signs.iter().any(|a| a.person_id == ctx.person_id() && a.decision == "pending");
                let last =
                    |decision: &str| signs.iter().filter(|a| a.decision == decision).filter_map(|a| a.decided_at).max();
                let in_force = matches!(p.status.as_str(), "scheduled" | "active" | "archived");
                PlanListItem {
                    plan: p.into(),
                    item_count: own.len(),
                    items_total: own.iter().map(|i| resolved_amount(i.pct, i.amount, p.monthly_amount)).sum(),
                    submitter: p.submitted_by.and_then(person),
                    creator: p.created_by.and_then(person),
                    approved_at: if in_force { last("approved") } else { None },
                    rejected_at: if p.status == "rejected" { last("rejected") } else { None },
                    approvals: ApprovalsSummary {
                        approved: with("approved"),
                        pending: with("pending"),
                        rejected: with("rejected"),
                        total: signs.len(),
                        awaiting_me,
                    },
                }
            })
            .collect(),
    ))
}

/// Create a draft, empty or copied from `basedOnId` (targets and items included).
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/plans",
    operation_id = "createPlan",
    tag = "plans",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreatePlan,
    responses(
        (status = 201, description = "Bozza creata", body = PlanDetail),
        (status = 400, description = "Mese di partenza non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o versione di partenza non trovati", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreatePlan>,
) -> ApiResult<(StatusCode, Json<PlanDetail>)> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    req.validate()?;

    let base = match req.based_on_id {
        Some(id) => Some(find_plan(&state.db, account_id, id).await?),
        None => None,
    };
    let monthly = req.monthly_amount.or(base.as_ref().map(|b| b.monthly_amount)).unwrap_or_default();
    check_amount("monthlyAmount", monthly)?;
    let tolerance = req.tolerance_pts.or(base.as_ref().map(|b| b.tolerance_pts)).unwrap_or(Decimal::TWO);
    check_tolerance(tolerance)?;
    let effective_from = req.effective_from.as_deref().map(month::parse).transpose()?;

    let txn = state.db.begin().await?;
    let number = plan_versions::Entity::find()
        .filter(plan_versions::Column::AccountId.eq(account_id))
        .order_by_desc(plan_versions::Column::Number)
        .one(&txn)
        .await?
        .map_or(1, |p| p.number + 1);
    let name = req
        .name
        .map(|n| n.trim().to_owned())
        .filter(|n| !n.is_empty())
        .or(base.as_ref().map(|b| b.name.clone()))
        .unwrap_or_else(|| format!("Piano v{number}"));
    let plan = plan_versions::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        number: Set(number),
        name: Set(name),
        note: Set(req.note.filter(|n| !n.trim().is_empty())),
        status: Set("draft".into()),
        monthly_amount: Set(monthly),
        tolerance_pts: Set(tolerance),
        effective_from: Set(effective_from),
        effective_to: Set(None),
        based_on_id: Set(base.as_ref().map(|b| b.id)),
        created_by: Set(Some(ctx.person_id())),
        created_at: Set(Utc::now().into()),
        ..Default::default()
    }
    .insert(&txn)
    .await?;

    if let Some(base) = &base {
        for t in allocation_targets::Entity::find()
            .filter(allocation_targets::Column::PlanVersionId.eq(base.id))
            .all(&txn)
            .await?
        {
            allocation_targets::ActiveModel {
                plan_version_id: Set(plan.id),
                category_id: Set(t.category_id),
                target_pct: Set(t.target_pct),
            }
            .insert(&txn)
            .await?;
        }
        for item in load_items(&txn, base.id).await? {
            plan_items::ActiveModel {
                id: Set(Uuid::now_v7()),
                plan_version_id: Set(plan.id),
                kind: Set(item.kind),
                label: Set(item.label),
                category_id: Set(item.category_id),
                instrument_id: Set(item.instrument_id),
                platform_id: Set(item.platform_id),
                pct: Set(item.pct),
                amount: Set(item.amount),
                pac_day: Set(item.pac_day),
                sort: Set(item.sort),
            }
            .insert(&txn)
            .await?;
        }
    }
    audit::Event::on(&ctx, "plan.draft_created", Some(plan.id)).after(PlanSummary::from(&plan)).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(build_detail(&state, &ctx, plan).await?)))
}

/// One version with targets, items, approvals and, when active (and with `balance.view`), live adherence.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/plans/{plan_id}",
    operation_id = "getPlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Versione del piano"),
    ),
    responses(
        (status = 200, description = "Versione del piano", body = PlanDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<PlanDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    promote_due(&state, account_id).await?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    Ok(Json(build_detail(&state, &ctx, plan).await?))
}

/// Edit a draft's name, note, monthly amount, tolerance or start month.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/plans/{plan_id}",
    operation_id = "updatePlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Bozza del piano"),
    ),
    request_body = UpdatePlan,
    responses(
        (status = 200, description = "Bozza aggiornata", body = PlanDetail),
        (status = 400, description = "Mese di partenza non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il piano non è una bozza", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi o voci oltre l'importo mensile", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdatePlan>,
) -> ApiResult<Json<PlanDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    req.validate()?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    require_status(&plan, "draft")?;

    let before = PlanSummary::from(&plan);
    let mut am = plan.clone().into_active_model();
    if let Some(name) = req.name {
        let name = name.trim().to_owned();
        if name.is_empty() {
            return Err(invalid("name", "length", "Il nome non può essere vuoto"));
        }
        am.name = Set(name);
    }
    if let Some(note) = req.note {
        am.note = Set(note.filter(|n| !n.trim().is_empty()));
    }
    if let Some(monthly) = req.monthly_amount {
        check_amount("monthlyAmount", monthly)?;
        let items = load_items(&state.db, plan.id).await?;
        let total: Decimal = items.iter().map(|i| resolved_amount(i.pct, i.amount, monthly)).sum();
        if total > monthly {
            return Err(invalid("monthlyAmount", "items_exceed_amount", items_exceed(total, monthly)));
        }
        am.monthly_amount = Set(monthly);
    }
    if let Some(tolerance) = req.tolerance_pts {
        check_tolerance(tolerance)?;
        am.tolerance_pts = Set(tolerance);
    }
    if let Some(from) = req.effective_from {
        am.effective_from = Set(from.as_deref().map(month::parse).transpose()?);
    }
    let txn = state.db.begin().await?;
    let plan = am.update(&txn).await?;
    audit::Event::on(&ctx, "plan.draft_updated", Some(plan.id))
        .before(before)
        .after(PlanSummary::from(&plan))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(build_detail(&state, &ctx, plan).await?))
}

/// Delete a draft.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/plans/{plan_id}",
    operation_id = "deletePlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Bozza del piano"),
    ),
    responses(
        (status = 204, description = "Bozza eliminata"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il piano non è una bozza", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    require_status(&plan, "draft")?;
    let txn = state.db.begin().await?;
    audit::Event::on(&ctx, "plan.draft_deleted", Some(plan.id)).before(PlanSummary::from(&plan)).record(&txn).await?;
    plan_versions::Entity::delete_by_id(plan.id).exec(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Replace the draft's targets. Every category of the account must appear once and the targets must sum to 100.
#[utoipa::path(
    put,
    path = "/accounts/{account_id}/plans/{plan_id}/targets",
    operation_id = "putPlanTargets",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Bozza del piano"),
    ),
    request_body = PutTargets,
    responses(
        (status = 200, description = "Target aggiornati", body = PlanDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il piano non è una bozza", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Categorie mancanti, ripetute o target che non sommano 100%", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn put_targets(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<PutTargets>,
) -> ApiResult<Json<PlanDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    require_status(&plan, "draft")?;

    let categories: HashSet<Uuid> = categories(&state.db, account_id).await?.into_iter().map(|c| c.id).collect();
    let mut seen = HashSet::new();
    for t in &req.targets {
        if !categories.contains(&t.category_id) {
            return Err(invalid("targets", "unknown_category", "Una delle categorie non appartiene al conto"));
        }
        if !seen.insert(t.category_id) {
            return Err(invalid("targets", "duplicate_category", "Ogni categoria va indicata una sola volta"));
        }
        if t.target_pct < Decimal::ZERO || t.target_pct > Decimal::ONE_HUNDRED {
            return Err(invalid("targets", "range", "I target vanno da 0 a 100%"));
        }
        if t.target_pct.normalize().scale() > 4 {
            return Err(invalid("targets", "precision", "I target hanno al massimo 4 decimali"));
        }
    }
    if seen.len() != categories.len() {
        return Err(invalid("targets", "missing_category", "Indica un target per ogni categoria del conto"));
    }
    let total: Decimal = req.targets.iter().map(|t| t.target_pct).sum();
    if total != Decimal::ONE_HUNDRED {
        return Err(invalid("targets", "sum", format!("I target sommano {} invece di 100%", fmt::pct(total))));
    }

    let txn = state.db.begin().await?;
    allocation_targets::Entity::delete_many()
        .filter(allocation_targets::Column::PlanVersionId.eq(plan.id))
        .exec(&txn)
        .await?;
    for t in &req.targets {
        allocation_targets::ActiveModel {
            plan_version_id: Set(plan.id),
            category_id: Set(t.category_id),
            target_pct: Set(t.target_pct),
        }
        .insert(&txn)
        .await?;
    }
    let after: HashMap<Uuid, Decimal> = req.targets.iter().map(|t| (t.category_id, t.target_pct)).collect();
    audit::Event::on(&ctx, "plan.targets_updated", Some(plan.id)).after(after).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(build_detail(&state, &ctx, plan).await?))
}

/// Replace the draft's items. Items carrying the `id` of an existing item of this draft are updated in place.
#[utoipa::path(
    put,
    path = "/accounts/{account_id}/plans/{plan_id}/items",
    operation_id = "putPlanItems",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Bozza del piano"),
    ),
    request_body = PutItems,
    responses(
        (status = 200, description = "Voci aggiornate", body = PlanDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il piano non è una bozza", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Voci non valide o oltre l'importo mensile", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn put_items(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<PutItems>,
) -> ApiResult<Json<PlanDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    req.validate()?;
    if req.items.len() > MAX_ITEMS {
        return Err(invalid("items", "too_many", format!("Al massimo {MAX_ITEMS} voci")));
    }
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    require_status(&plan, "draft")?;

    let categories: HashSet<Uuid> = categories(&state.db, account_id).await?.into_iter().map(|c| c.id).collect();
    let existing: HashSet<Uuid> = load_items(&state.db, plan.id).await?.into_iter().map(|i| i.id).collect();
    let mut total = Decimal::ZERO;
    let mut kept = HashSet::new();
    for item in &req.items {
        if !ITEM_KINDS.contains(&item.kind.as_str()) {
            return Err(invalid("kind", "one_of", format!("Tipo di voce sconosciuto: «{}»", item.kind)));
        }
        match (item.pct, item.amount) {
            (Some(p), None) if p > Decimal::ZERO && p <= Decimal::ONE_HUNDRED => {}
            (None, Some(a)) if a > Decimal::ZERO && a <= MAX_AMOUNT => {}
            (Some(_), Some(_)) | (None, None) => {
                return Err(invalid("items", "pct_or_amount", "Indica una percentuale o un importo, uno solo dei due"));
            }
            _ => {
                return Err(invalid("items", "range", "La percentuale va da 0 a 100 e l'importo deve essere positivo"));
            }
        }
        if let Some(c) = item.category_id
            && !categories.contains(&c)
        {
            return Err(invalid("categoryId", "unknown_category", "La categoria non appartiene al conto"));
        }
        if let Some(id) = item.id {
            if !existing.contains(&id) {
                return Err(invalid("id", "unknown_item", "La voce non fa parte di questa bozza"));
            }
            if !kept.insert(id) {
                return Err(invalid("id", "duplicate_item", "Ogni voce va indicata una sola volta"));
            }
        }
        total += resolved_amount(item.pct, item.amount, plan.monthly_amount);
    }
    if total > plan.monthly_amount {
        return Err(invalid("items", "items_exceed_amount", items_exceed(total, plan.monthly_amount)));
    }
    check_catalog(&state.db, ctx.household_id(), &req.items).await?;

    let txn = state.db.begin().await?;
    let removed: Vec<Uuid> = existing.difference(&kept).copied().collect();
    if !removed.is_empty() {
        plan_items::Entity::delete_many().filter(plan_items::Column::Id.is_in(removed)).exec(&txn).await?;
    }
    for (sort, item) in req.items.into_iter().enumerate() {
        let am = plan_items::ActiveModel {
            id: Set(item.id.unwrap_or_else(Uuid::now_v7)),
            plan_version_id: Set(plan.id),
            kind: Set(item.kind),
            label: Set(item.label.trim().to_owned()),
            category_id: Set(item.category_id),
            instrument_id: Set(item.instrument_id),
            platform_id: Set(item.platform_id),
            pct: Set(item.pct),
            amount: Set(item.amount),
            pac_day: Set(item.pac_day),
            sort: Set(sort as i32),
        };
        if item.id.is_some() {
            am.update(&txn).await?
        } else {
            am.insert(&txn).await?
        };
    }
    audit::Event::on(&ctx, "plan.items_updated", Some(plan.id))
        .after(serde_json::json!({ "itemsTotal": total }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(build_detail(&state, &ctx, plan).await?))
}

/// Per-category target changes and item adds/removes/changes against another version (default: the active one).
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/plans/{plan_id}/diff",
    operation_id = "diffPlan",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("plan_id" = Uuid, Path, description = "Versione del piano"),
        DiffQuery,
    ),
    responses(
        (status = 200, description = "Differenze rispetto all'altra versione", body = PlanDiff),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o piano non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn diff(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, plan_id)): Path<(Uuid, Uuid)>,
    Query(q): Query<DiffQuery>,
) -> ApiResult<Json<PlanDiff>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    promote_due(&state, account_id).await?;
    let plan = find_plan(&state.db, account_id, plan_id).await?;
    let against = match q.against {
        Some(id) => Some(find_plan(&state.db, account_id, id).await?),
        None => active_plan(&state.db, account_id).await?.filter(|a| a.id != plan.id),
    };

    let cats = categories(&state.db, account_id).await?;
    let after_t = targets(&state.db, plan.id).await?;
    let before_t = match &against {
        Some(a) => targets(&state.db, a.id).await?,
        None => HashMap::new(),
    };
    let target_changes = cats
        .iter()
        .filter_map(|c| {
            let before = before_t.get(&c.id).copied();
            let after = after_t.get(&c.id).copied();
            let delta = after.unwrap_or_default() - before.unwrap_or_default();
            (before != after).then(|| TargetChange {
                category_id: c.id,
                key: c.key.clone(),
                label: c.label.clone(),
                before,
                after,
                delta_pts: delta,
            })
        })
        .collect();

    let after_items: Vec<ItemDto> =
        load_items(&state.db, plan.id).await?.iter().map(|i| ItemDto::new(i, plan.monthly_amount)).collect();
    let before_items: Vec<ItemDto> = match &against {
        Some(a) => load_items(&state.db, a.id).await?.iter().map(|i| ItemDto::new(i, a.monthly_amount)).collect(),
        None => Vec::new(),
    };
    let (added, removed, changed) = diff_items(before_items, after_items);

    Ok(Json(PlanDiff {
        plan: (&plan).into(),
        monthly_amount_before: against.as_ref().map(|a| a.monthly_amount),
        against: against.as_ref().map(Into::into),
        monthly_amount_after: plan.monthly_amount,
        targets: target_changes,
        added,
        removed,
        changed,
    }))
}

// ---------- helpers ----------

/// Pair items across versions: same instrument first, then same label (case-insensitive).
fn diff_items(before: Vec<ItemDto>, after: Vec<ItemDto>) -> (Vec<ItemDto>, Vec<ItemDto>, Vec<ItemChange>) {
    let mut remaining: Vec<Option<ItemDto>> = before.into_iter().map(Some).collect();
    let mut added = Vec::new();
    let mut changed = Vec::new();
    let take = |remaining: &mut Vec<Option<ItemDto>>, pred: &dyn Fn(&ItemDto) -> bool| {
        remaining.iter_mut().find(|b| b.as_ref().is_some_and(pred)).and_then(Option::take)
    };
    for item in after {
        let matched = item
            .instrument_id
            .and_then(|inst| take(&mut remaining, &|b: &ItemDto| b.instrument_id == Some(inst)))
            .or_else(|| {
                let label = item.label.to_lowercase();
                take(&mut remaining, &|b: &ItemDto| b.label.to_lowercase() == label)
            });
        match matched {
            None => added.push(item),
            Some(prev) => {
                let mut fields = Vec::new();
                if prev.label != item.label {
                    fields.push("label");
                }
                if prev.kind != item.kind {
                    fields.push("kind");
                }
                if prev.category_id != item.category_id {
                    fields.push("categoryId");
                }
                if prev.instrument_id != item.instrument_id {
                    fields.push("instrumentId");
                }
                if prev.platform_id != item.platform_id {
                    fields.push("platformId");
                }
                if prev.pct != item.pct {
                    fields.push("pct");
                }
                if prev.amount != item.amount {
                    fields.push("amount");
                }
                if prev.pac_day != item.pac_day {
                    fields.push("pacDay");
                }
                let amount_delta = item.resolved_amount - prev.resolved_amount;
                if !fields.is_empty() || !amount_delta.is_zero() {
                    changed.push(ItemChange { before: prev, after: item, fields, amount_delta });
                }
            }
        }
    }
    let removed = remaining.into_iter().flatten().collect();
    (added, removed, changed)
}

pub(super) async fn categories(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Vec<asset_categories::Model>> {
    Ok(asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .order_by_asc(asset_categories::Column::Sort)
        .all(db)
        .await?)
}

pub(super) async fn targets(db: &impl ConnectionTrait, plan_id: Uuid) -> ApiResult<HashMap<Uuid, Decimal>> {
    Ok(allocation_targets::Entity::find()
        .filter(allocation_targets::Column::PlanVersionId.eq(plan_id))
        .all(db)
        .await?
        .into_iter()
        .map(|t| (t.category_id, t.target_pct))
        .collect())
}

fn check_amount(field: &str, v: Decimal) -> ApiResult<()> {
    if v < Decimal::ZERO || v > MAX_AMOUNT {
        return Err(invalid(field, "range", "L'importo va da 0 a 1.000.000.000 €"));
    }
    Ok(())
}

fn check_tolerance(v: Decimal) -> ApiResult<()> {
    if v < Decimal::ZERO || v > MAX_TOLERANCE {
        return Err(invalid("tolerancePts", "range", "La tolleranza va da 0 a 20 punti"));
    }
    Ok(())
}

/// Referenced instruments must exist, and platforms be standard or the household's own.
async fn check_catalog(db: &impl ConnectionTrait, household_id: Uuid, items: &[ItemInput]) -> ApiResult<()> {
    let inst: HashSet<Uuid> = items.iter().filter_map(|i| i.instrument_id).collect();
    if !inst.is_empty() {
        let found = instruments::Entity::find()
            .filter(instruments::Column::Id.is_in(inst.iter().copied()))
            .all(db)
            .await?
            .len();
        if found != inst.len() {
            return Err(invalid("instrumentId", "unknown_instrument", "Strumento non trovato"));
        }
    }
    let plat: HashSet<Uuid> = items.iter().filter_map(|i| i.platform_id).collect();
    if !plat.is_empty() {
        let found = platforms::Entity::find()
            .filter(platforms::Column::Id.is_in(plat.iter().copied()))
            .filter(visible_to(household_id))
            .all(db)
            .await?
            .len();
        if found != plat.len() {
            return Err(invalid("platformId", "unknown_platform", "Piattaforma non trovata"));
        }
    }
    Ok(())
}

/// The full view of a version: targets with category labels, items, approvals and, when active, adherence.
pub(super) async fn build_detail(
    state: &AppState,
    ctx: &AccountCtx,
    plan: plan_versions::Model,
) -> ApiResult<PlanDetail> {
    let db = &state.db;
    let cats = categories(db, plan.account_id).await?;
    let target_map = targets(db, plan.id).await?;
    let targets: Vec<TargetDto> = cats
        .iter()
        .map(|c| TargetDto {
            category_id: c.id,
            key: c.key.clone(),
            label: c.label.clone(),
            color: c.color.clone(),
            target_pct: target_map.get(&c.id).copied(),
        })
        .collect();
    let items: Vec<ItemDto> =
        load_items(db, plan.id).await?.iter().map(|i| ItemDto::new(i, plan.monthly_amount)).collect();
    let items_total: Decimal = items.iter().map(|i| i.resolved_amount).sum();

    let approvals =
        plan_approvals::Entity::find().filter(plan_approvals::Column::PlanVersionId.eq(plan.id)).all(db).await?;
    let people = persons_by_id(db, approvals.iter().map(|a| a.person_id).chain(plan.submitted_by).collect()).await?;
    let submitter = plan.submitted_by.and_then(|id| people.get(&id)).map(PersonRef::from);
    let approvals: Vec<ApprovalDto> = approvals
        .into_iter()
        .map(|a| {
            let person = people.get(&a.person_id);
            ApprovalDto {
                person_id: a.person_id,
                display_name: person.map(|p| p.display_name.clone()).unwrap_or_default(),
                initials: person.map(|p| p.initials.clone()).unwrap_or_default(),
                decision: a.decision,
                method: a.method,
                comment: a.comment,
                decided_at: a.decided_at,
            }
        })
        .collect();

    let adherence = if plan.status == "active" && ctx.can(Permission::BalanceView) {
        Some(valuation::load(db, plan.account_id).await?.allocation)
    } else {
        None
    };
    Ok(PlanDetail {
        targets_total: target_map.values().copied().sum(),
        unallocated: money(plan.monthly_amount - items_total),
        approved_count: approvals.iter().filter(|a| a.decision == "approved").count(),
        plan: (&plan).into(),
        targets,
        items,
        items_total,
        submitter,
        approvals,
        adherence,
    })
}

/// 422 unless the draft is complete enough to submit: targets set (sum 100) and at least one item within budget.
pub(super) async fn check_submittable(db: &impl ConnectionTrait, plan: &plan_versions::Model) -> ApiResult<()> {
    let target_map = targets(db, plan.id).await?;
    let cats = categories(db, plan.account_id).await?;
    if cats.iter().any(|c| !target_map.contains_key(&c.id)) {
        return Err(invalid("targets", "missing_category", "Prima di inviare, imposta un target per ogni categoria"));
    }
    if target_map.values().copied().sum::<Decimal>() != Decimal::ONE_HUNDRED {
        return Err(invalid("targets", "sum", "I target devono sommare 100%"));
    }
    let items = load_items(db, plan.id).await?;
    if items.is_empty() {
        return Err(invalid("items", "required", "Prima di inviare, aggiungi almeno una voce"));
    }
    let total: Decimal = items.iter().map(|i| resolved_amount(i.pct, i.amount, plan.monthly_amount)).sum();
    if total > plan.monthly_amount {
        return Err(invalid("items", "items_exceed_amount", items_exceed(total, plan.monthly_amount)));
    }
    Ok(())
}

/// "Le voci sommano 1.200 €/mese, più dei 1.000 €/mese del piano".
fn items_exceed(total: Decimal, monthly: Decimal) -> String {
    format!("Le voci sommano {}, più dei {} del piano", fmt::eur_month(total), fmt::eur_month(monthly))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn item(label: &str, pct: Decimal) -> ItemDto {
        ItemDto {
            id: Uuid::now_v7(),
            kind: "investment".into(),
            label: label.into(),
            category_id: None,
            instrument_id: None,
            platform_id: None,
            pct: Some(pct),
            amount: None,
            resolved_amount: pct * dec!(10),
            pac_day: None,
            sort: 0,
        }
    }

    #[test]
    fn items_pair_by_label() {
        let before = vec![item("FTSE All-World", dec!(44)), item("Temi", dec!(12))];
        let after = vec![item("ftse all-world", dec!(35)), item("Nasdaq 100", dec!(15))];
        let (added, removed, changed) = diff_items(before, after);
        assert_eq!(added.len(), 1);
        assert_eq!(added[0].label, "Nasdaq 100");
        assert_eq!(removed.len(), 1);
        assert_eq!(removed[0].label, "Temi");
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].fields, vec!["label", "pct"]);
        assert_eq!(changed[0].amount_delta, dec!(-90));
    }
}
