//! Goals, their funding sources and contributions (docs/features/06-obiettivi.md, D6).
//!
//! - A goal earmarks part of the account's plan: each funding source points to a plan item (or is a labelled
//!   amount, e.g. from the budget) with a monthly amount. Funding never changes the plan itself.
//! - `saved_amount` is a labelled share of real holdings; contributions move it (negative = withdrawal).
//! - Every response carries the projection (`domain::projection`) and the account's coherence check: goal funding
//!   against the active plan and against each plan item it draws from, and money put aside against the account's
//!   patrimonio.
//! - "Ogni euro ha un solo obiettivo": a plan item's monthly amount is earmarked at most once (Σ sources ≤ item,
//!   `exceeds_item`), and the goals of an account never put aside more than its patrimonio (Σ saved ≤ valuation
//!   total, `exceeds_wealth` on create and on manual contributions). Purchases recorded from the monthly plan credit
//!   goals without the check, since they add the same money to the holdings; a market drop can still push the
//!   goals over the patrimonio, which the coherence check reports (`saved_exceeds_wealth`).

use std::collections::HashMap;

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{goal_contributions, goal_funding_sources, goals, plan_items, plan_versions};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::json;
use utoipa::{IntoParams, OpenApi, ToSchema};
use uuid::Uuid;
use validator::Validate;

use crate::{
    audit,
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    domain::{
        format as fmt, month,
        projection::{self, GoalInput, GoalStatus, Projection},
        risk,
        valuation::{self, money},
    },
    error::{ApiError, ApiResult},
    state::AppState,
};

pub mod credits;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/goals", get(household_goals))
        .route("/accounts/{account_id}/goals", get(list).post(create))
        .route("/accounts/{account_id}/goals/{goal_id}", get(detail).patch(update).delete(remove))
        .route("/accounts/{account_id}/goals/{goal_id}/archive", post(archive))
        .route("/accounts/{account_id}/goals/{goal_id}/funding", put(put_funding))
        .route("/accounts/{account_id}/goals/{goal_id}/contributions", get(list_contributions).post(contribute))
}

const KINDS: &[&str] = &["standard", EMERGENCY_FUND, "retirement"];
/// The goal kind whose target follows the account's emergency-fund risk rule.
const EMERGENCY_FUND: &str = "emergency_fund";
const HOLDING_POLICIES: &[&str] = &["liquid", "balanced", "growth"];
const MAX_AMOUNT: Decimal = Decimal::from_parts(3_567_587_328, 232, 0, false, 0); // 1e12

// ---------- DTOs ----------

/// A monthly amount earmarked for the goal: a plan item, or a labelled amount (e.g. from the budget).
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalFundingSource)]
pub struct FundingDto {
    pub id: Uuid,
    pub plan_item_id: Option<Uuid>,
    pub label: String,
    pub monthly_amount: Decimal,
    /// Monthly amount of the plan item this source draws from, so the goal's share of it can be shown ("100 of
    /// 440 €/month"); `None` for labelled amounts.
    pub item_amount: Option<Decimal>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Goal)]
pub struct GoalDto {
    pub id: Uuid,
    pub account_id: Uuid,
    #[schema(example = "Fondo emergenze")]
    pub name: String,
    #[schema(example = "flag")]
    pub icon: String,
    #[schema(example = "primary")]
    pub color: String,
    /// `standard`, `emergency_fund`, `retirement`.
    #[schema(example = "standard")]
    pub kind: String,
    /// The amount to reach. For an emergency-fund goal it follows the account's risk rule (`targetSource =
    /// emergency_rule`): months of expenses × average monthly expenses, the same figure Rischio checks.
    pub target_amount: Decimal,
    /// `manual` (set on the goal) or `emergency_rule` (emergency-fund goal: from the risk rule and the budget).
    #[schema(value_type = String, example = "manual")]
    pub target_source: &'static str,
    /// Months of expenses behind an `emergency_rule` target.
    pub target_months: Option<Decimal>,
    /// Target month (`YYYY-MM-01`).
    pub deadline: Option<NaiveDate>,
    /// `liquid`, `balanced`, `growth`.
    #[schema(example = "balanced")]
    pub holding_policy: String,
    /// Expected yearly return, -10 to 30.
    pub expected_return_pct: Decimal,
    /// Labelled share of the account's holdings put aside for the goal.
    pub saved_amount: Decimal,
    pub achieved_at: Option<DateTime<FixedOffset>>,
    pub archived_at: Option<DateTime<FixedOffset>>,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
    pub funding: Vec<FundingDto>,
    pub projection: Projection,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalCoherenceWarning)]
pub struct CoherenceWarning {
    /// `no_active_plan`, `funding_exceeds_plan`, `funding_exceeds_item`, `source_not_in_active_plan`,
    /// `saved_exceeds_wealth`.
    #[schema(value_type = String, example = "funding_exceeds_item")]
    pub code: &'static str,
    pub message: String,
    pub plan_item_id: Option<Uuid>,
    pub goal_ids: Vec<Uuid>,
    /// The amount over the limit.
    pub excess: Option<Decimal>,
}

/// Goal funding against the plan (D6): goals earmark plan items, they do not add money.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalCoherence)]
pub struct Coherence {
    pub plan_id: Option<Uuid>,
    pub plan_monthly_amount: Option<Decimal>,
    /// Σ monthly funding of the account's active goals.
    pub funding_total: Decimal,
    /// Plan amount not earmarked by any goal (`None` without an active plan).
    pub unearmarked: Option<Decimal>,
    /// Σ saved of the account's active goals: the part of the patrimonio already assigned to a goal.
    pub earmarked: Decimal,
    /// The account's patrimonio (value of its open holdings); `None` without `balance.view`.
    pub wealth: Option<Decimal>,
    /// Patrimonio not assigned to any goal (`wealth − earmarked`, at least 0); `None` without `balance.view`.
    pub free_wealth: Option<Decimal>,
    pub warnings: Vec<CoherenceWarning>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalSummary)]
pub struct Summary {
    pub total_saved: Decimal,
    /// Σ monthly funding.
    pub total_monthly: Decimal,
    /// Reached or on track.
    pub on_track: usize,
    pub total: usize,
}

/// An account's goals with totals and the coherence check against its plan.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct GoalList {
    pub goals: Vec<GoalDto>,
    pub summary: Summary,
    pub coherence: Coherence,
}

/// A goal with the account's coherence check.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct GoalDetail {
    #[serde(flatten)]
    pub goal: GoalDto,
    pub coherence: Coherence,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AccountGoals {
    pub account_id: Uuid,
    pub account_name: String,
    pub goals: Vec<GoalDto>,
    pub coherence: Coherence,
}

/// The active goals of every account the caller can see in the household.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct HouseholdGoals {
    pub accounts: Vec<AccountGoals>,
    pub summary: Summary,
}

/// Money put aside for a goal (negative = withdrawn).
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalContribution)]
pub struct ContributionDto {
    pub id: Uuid,
    pub day: NaiveDate,
    pub amount: Decimal,
    pub note: Option<String>,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
    /// Set when the contribution came from marking a "Piano del mese" item done.
    pub monthly_run_item_id: Option<Uuid>,
}

impl From<goal_contributions::Model> for ContributionDto {
    fn from(c: goal_contributions::Model) -> Self {
        Self {
            id: c.id,
            day: c.day,
            amount: c.amount,
            monthly_run_item_id: c.monthly_run_item_id,
            note: c.note,
            created_by: c.created_by,
            created_at: c.created_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalContributionResult)]
pub struct ContributionResult {
    pub contribution: ContributionDto,
    /// The goal after the contribution.
    pub goal: GoalDto,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// List the archived goals instead of the active ones.
    #[serde(default)]
    pub archived: bool,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateGoal {
    #[validate(length(min = 1, max = 80))]
    #[schema(min_length = 1, max_length = 80, example = "Fondo emergenze")]
    pub name: String,
    /// Defaults to `flag`.
    #[validate(length(min = 1, max = 40))]
    #[schema(min_length = 1, max_length = 40)]
    pub icon: Option<String>,
    /// Defaults to `primary`.
    #[validate(length(min = 1, max = 40))]
    #[schema(min_length = 1, max_length = 40)]
    pub color: Option<String>,
    /// `standard` (default), `emergency_fund`, `retirement`.
    pub kind: Option<String>,
    /// EUR, greater than 0.
    #[schema(example = 10000)]
    pub target_amount: Decimal,
    /// `YYYY-MM`, not in the past.
    #[schema(example = "2028-06")]
    pub deadline: Option<String>,
    /// `liquid`, `balanced` (default), `growth`.
    pub holding_policy: Option<String>,
    /// Expected yearly return, -10 to 30 (default 0).
    pub expected_return_pct: Option<Decimal>,
    /// Already put aside (a labelled share of existing holdings): at most the account's patrimonio not yet assigned
    /// to its other active goals.
    pub saved_amount: Option<Decimal>,
    /// Funding sources to store with the goal, as in `PUT …/funding` (at most 20). The goal and its sources are
    /// saved in one transaction: an invalid or over-booked source (422 `exceeds_item` on `monthlyAmount`) creates
    /// nothing.
    #[validate(nested)]
    pub funding: Option<Vec<FundingInput>>,
}

/// Goal changes; absent fields are kept, `null` clears `deadline`.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateGoal {
    #[validate(length(min = 1, max = 80))]
    #[schema(min_length = 1, max_length = 80)]
    pub name: Option<String>,
    #[validate(length(min = 1, max = 40))]
    #[schema(min_length = 1, max_length = 40)]
    pub icon: Option<String>,
    #[validate(length(min = 1, max = 40))]
    #[schema(min_length = 1, max_length = 40)]
    pub color: Option<String>,
    /// `standard`, `emergency_fund`, `retirement`.
    pub kind: Option<String>,
    pub target_amount: Option<Decimal>,
    /// `YYYY-MM`, not in the past.
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<String>, example = "2028-06")]
    pub deadline: Option<Option<String>>,
    /// `liquid`, `balanced`, `growth`.
    pub holding_policy: Option<String>,
    pub expected_return_pct: Option<Decimal>,
}

/// A funding source: a plan item of the active or draft plan, or a labelled amount.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = GoalFundingInput)]
pub struct FundingInput {
    pub plan_item_id: Option<Uuid>,
    /// Required without `planItemId`; defaults to the plan item's label.
    #[validate(length(min = 1, max = 120))]
    #[schema(min_length = 1, max_length = 120)]
    pub label: Option<String>,
    /// EUR per month, ≥ 0; within what the plan item has free.
    pub monthly_amount: Decimal,
}

/// The goal's full list of funding sources (at most 20).
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[schema(as = PutGoalFunding)]
pub struct PutFunding {
    #[validate(nested)]
    pub sources: Vec<FundingInput>,
}

const MAX_SOURCES: usize = 20;

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = NewGoalContribution)]
pub struct NewContribution {
    /// Positive to put aside (within the patrimonio not yet assigned to a goal), negative to withdraw; not zero.
    #[schema(example = 200)]
    pub amount: Decimal,
    /// Defaults to today.
    pub day: Option<NaiveDate>,
    #[validate(length(max = 500))]
    #[schema(max_length = 500)]
    pub note: Option<String>,
}

fn double_option<'de, T: Deserialize<'de>, D: Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// 422 with a `{ field: [{ code, message }] }` body: `code` is a stable snake_case key, `message` the Italian text.
fn invalid(field: &str, code: &str, message: impl Into<String>) -> ApiError {
    ApiError::Validation(json!({ field: [{ "code": code, "message": message.into() }] }))
}

// ---------- handlers ----------

/// Every goal the caller can see across the household (6.1 "Famiglia · N conti").
#[utoipa::path(
    get,
    path = "/goals",
    operation_id = "listHouseholdGoals",
    tag = "goals",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Obiettivi attivi dei conti visibili, per conto", body = HouseholdGoals),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
async fn household_goals(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<HouseholdGoals>> {
    let hh = authz::household(&state.db, &user).await?;
    let mut accounts = Vec::new();
    let mut all = Vec::new();
    for (account, grant) in authz::visible_accounts(&state.db, hh.person.id).await? {
        if account.household_id != hh.household_id {
            continue;
        }
        let Some(role) = authz::Role::parse(&grant.role) else { continue };
        let permissions = authz::effective_permissions(role, &grant.permission_overrides);
        if !permissions.contains(&Permission::AccountView) {
            continue;
        }
        let rows = load_goals(&state.db, account.id, false).await?;
        let coherence = coherence(&state.db, account.id, permissions.contains(&Permission::BalanceView)).await?;
        let goals = to_dtos(&state.db, rows).await?;
        all.extend(goals.iter().cloned());
        accounts.push(AccountGoals { account_id: account.id, account_name: account.name, goals, coherence });
    }
    Ok(Json(HouseholdGoals { summary: summary(&all), accounts }))
}

/// The account's goals (active, or archived with `archived=true`) with totals and the coherence check.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/goals",
    operation_id = "listGoals",
    tag = "goals",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), ListQuery),
    responses(
        (status = 200, description = "Obiettivi del conto", body = GoalList),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<GoalList>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let rows = load_goals(&state.db, account_id, q.archived).await?;
    let goals = to_dtos(&state.db, rows).await?;
    let coherence = coherence(&state.db, account_id, ctx.can(Permission::BalanceView)).await?;
    Ok(Json(GoalList { summary: summary(&goals), coherence, goals }))
}

/// Create a goal; it starts without funding sources.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/goals",
    operation_id = "createGoal",
    tag = "goals",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateGoal,
    responses(
        (status = 201, description = "Obiettivo creato", body = GoalDetail),
        (status = 400, description = "Scadenza non valida", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi, fonti non valide, voce del piano già impegnata (`exceeds_item`) o messo da parte oltre il patrimonio libero del conto (`exceeds_wealth`): non viene creato nulla", body = crate::openapi::ErrorResponse),
    )
)]
async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateGoal>,
) -> ApiResult<(StatusCode, Json<GoalDetail>)> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::GoalsEdit)?;
    ctx.require_writable()?;
    req.validate()?;
    let kind = req.kind.unwrap_or_else(|| "standard".into());
    check_enum("kind", &kind, KINDS)?;
    let policy = req.holding_policy.unwrap_or_else(|| "balanced".into());
    check_enum("holdingPolicy", &policy, HOLDING_POLICIES)?;
    check_target(req.target_amount)?;
    let expected_return = req.expected_return_pct.unwrap_or_default();
    check_return(expected_return)?;
    let saved = req.saved_amount.unwrap_or_default();
    if saved < Decimal::ZERO || saved > MAX_AMOUNT {
        return Err(invalid("savedAmount", "range", "L'importo messo da parte non può essere negativo"));
    }
    let deadline = parse_deadline(req.deadline.as_deref())?;
    if let Some(sources) = &req.funding {
        check_source_count(sources.len())?;
    }

    let now = Utc::now();
    let txn = state.db.begin().await?;
    check_wealth(&txn, &ctx, account_id, "savedAmount", money(saved)).await?;
    let goal = goals::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        name: Set(req.name.trim().to_owned()),
        icon: Set(req.icon.unwrap_or_else(|| "flag".into())),
        color: Set(req.color.unwrap_or_else(|| "primary".into())),
        kind: Set(kind),
        target_amount: Set(money(req.target_amount)),
        deadline: Set(deadline),
        holding_policy: Set(policy),
        expected_return_pct: Set(expected_return),
        saved_amount: Set(money(saved)),
        achieved_at: Set((saved >= req.target_amount).then(|| now.into())),
        archived_at: Set(None),
        created_by: Set(Some(ctx.person_id())),
        created_at: Set(now.into()),
    }
    .insert(&txn)
    .await?;
    audit::Event::on(&ctx, "goal.created", Some(goal.id)).after(&goal).record(&txn).await?;
    if let Some(sources) = req.funding.filter(|s| !s.is_empty()) {
        // An error here drops `txn`, so the goal is not created either.
        let (count, total) = replace_funding(&txn, account_id, goal.id, sources).await?;
        audit::Event::on(&ctx, "goal.funding_updated", Some(goal.id))
            .after(json!({ "sources": count, "monthlyTotal": total }))
            .record(&txn)
            .await?;
    }
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(goal_detail(&state, &ctx, goal).await?)))
}

/// One goal with its projection and the account's coherence check.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/goals/{goal_id}",
    operation_id = "getGoal",
    tag = "goals",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("goal_id" = Uuid, Path, description = "Obiettivo"),
    ),
    responses(
        (status = 200, description = "Obiettivo", body = GoalDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o obiettivo non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, goal_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<GoalDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let goal = find_goal(&state.db, account_id, goal_id).await?;
    Ok(Json(goal_detail(&state, &ctx, goal).await?))
}

/// Edit an active goal.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/goals/{goal_id}",
    operation_id = "updateGoal",
    tag = "goals",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("goal_id" = Uuid, Path, description = "Obiettivo"),
    ),
    request_body = UpdateGoal,
    responses(
        (status = 200, description = "Obiettivo aggiornato", body = GoalDetail),
        (status = 400, description = "Scadenza non valida", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o obiettivo non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "L'obiettivo è archiviato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, goal_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateGoal>,
) -> ApiResult<Json<GoalDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::GoalsEdit)?;
    ctx.require_writable()?;
    req.validate()?;
    let goal = find_goal(&state.db, account_id, goal_id).await?;
    require_not_archived(&goal)?;

    let req_kind = req.kind.clone();
    let before = goal.clone();
    let mut am = goal.clone().into_active_model();
    if let Some(name) = req.name {
        let name = name.trim().to_owned();
        if name.is_empty() {
            return Err(invalid("name", "length", "Il nome non può essere vuoto"));
        }
        am.name = Set(name);
    }
    if let Some(icon) = req.icon {
        am.icon = Set(icon);
    }
    if let Some(color) = req.color {
        am.color = Set(color);
    }
    if let Some(kind) = req.kind {
        check_enum("kind", &kind, KINDS)?;
        am.kind = Set(kind);
    }
    if let Some(policy) = req.holding_policy {
        check_enum("holdingPolicy", &policy, HOLDING_POLICIES)?;
        am.holding_policy = Set(policy);
    }
    if let Some(r) = req.expected_return_pct {
        check_return(r)?;
        am.expected_return_pct = Set(r);
    }
    if let Some(deadline) = req.deadline {
        am.deadline = Set(parse_deadline(deadline.as_deref())?);
    }
    if let Some(target) = req.target_amount {
        check_target(target)?;
        let kind = req_kind.as_deref().unwrap_or(&goal.kind);
        if kind == EMERGENCY_FUND {
            let mut probe = goal.clone();
            probe.kind = EMERGENCY_FUND.into();
            if let Some((rule_target, months)) =
                emergency_targets(&state.db, std::slice::from_ref(&probe)).await?.get(&goal.account_id).copied()
            {
                if money(target) != rule_target {
                    return Err(invalid(
                        "targetAmount",
                        "follows_risk_rule",
                        format!(
                            "Il traguardo del fondo emergenza segue la regola di Rischio: {} mesi di spese ({}). \
                             Cambia i mesi in Rischio",
                            fmt::num(months, if months.fract().is_zero() { 0 } else { 1 }),
                            fmt::eur(rule_target)
                        ),
                    ));
                }
            }
        }
        am.target_amount = Set(money(target));
        am.achieved_at = Set(achieved_at(&goal, goal.saved_amount, target));
    }
    let txn = state.db.begin().await?;
    let goal = am.update(&txn).await?;
    audit::Event::on(&ctx, "goal.updated", Some(goal.id)).before(&before).after(&goal).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(goal_detail(&state, &ctx, goal).await?))
}

/// Archive a goal: it becomes read-only and stops counting in the coherence check.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/goals/{goal_id}/archive",
    operation_id = "archiveGoal",
    tag = "goals",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("goal_id" = Uuid, Path, description = "Obiettivo"),
    ),
    responses(
        (status = 200, description = "Obiettivo archiviato", body = GoalDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o obiettivo non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "L'obiettivo è già archiviato", body = crate::openapi::ErrorResponse),
    )
)]
async fn archive(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, goal_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<GoalDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::GoalsEdit)?;
    ctx.require_writable()?;
    let goal = find_goal(&state.db, account_id, goal_id).await?;
    require_not_archived(&goal)?;
    let txn = state.db.begin().await?;
    let mut am = goal.into_active_model();
    am.archived_at = Set(Some(Utc::now().into()));
    let goal = am.update(&txn).await?;
    audit::Event::on(&ctx, "goal.archived", Some(goal.id)).after(&goal).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(goal_detail(&state, &ctx, goal).await?))
}

/// Delete a goal, active or archived (the client asks for confirmation). Its funding sources go with it, so the plan
/// items they earmarked are free again; its contributions go too, while the money stays in the holdings, and the
/// monthly items that credited it keep their state without the link. The deleted goal and what it released are
/// recorded in the audit log.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/goals/{goal_id}",
    operation_id = "deleteGoal",
    tag = "goals",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("goal_id" = Uuid, Path, description = "Obiettivo"),
    ),
    responses(
        (status = 204, description = "Obiettivo eliminato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o obiettivo non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, goal_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::GoalsEdit)?;
    ctx.require_writable()?;
    let txn = state.db.begin().await?;
    // Lock the goal so a concurrent contribution or funding change cannot land on a row being deleted.
    let goal = goals::Entity::find_by_id(goal_id)
        .filter(goals::Column::AccountId.eq(account_id))
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("goal"))?;
    let released = funding_of(&txn, vec![goal.id]).await?.remove(&goal.id).unwrap_or_default();
    let released_total: Decimal = released.iter().map(|s| s.monthly_amount).sum();
    let contributions =
        goal_contributions::Entity::find().filter(goal_contributions::Column::GoalId.eq(goal.id)).count(&txn).await?;
    goal_funding_sources::Entity::delete_many()
        .filter(goal_funding_sources::Column::GoalId.eq(goal.id))
        .exec(&txn)
        .await?;
    // Contributions cascade; monthly run items keep their state and lose the link (`ON DELETE SET NULL`).
    goals::Entity::delete_by_id(goal.id).exec(&txn).await?;
    audit::Event::on(&ctx, "goal.deleted", Some(goal.id))
        .before(json!({
            "goal": &goal,
            "funding": released,
            "releasedMonthly": released_total,
            "contributions": contributions,
        }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Replace the funding sources. A linked plan item must belong to the account's active or draft plan, and the
/// sources of all the account's active goals together cannot earmark more than the item's monthly amount: over-booking
/// is a 422 on `monthlyAmount` (code `exceeds_item`) saying how much of the item is still free.
#[utoipa::path(
    put,
    path = "/accounts/{account_id}/goals/{goal_id}/funding",
    operation_id = "putGoalFunding",
    tag = "goals",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("goal_id" = Uuid, Path, description = "Obiettivo"),
    ),
    request_body = PutFunding,
    responses(
        (status = 200, description = "Fonti aggiornate", body = GoalDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o obiettivo non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "L'obiettivo è archiviato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Fonti non valide o voce del piano già impegnata (`exceeds_item`)", body = crate::openapi::ErrorResponse),
    )
)]
async fn put_funding(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, goal_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<PutFunding>,
) -> ApiResult<Json<GoalDetail>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::GoalsEdit)?;
    ctx.require_writable()?;
    req.validate()?;
    check_source_count(req.sources.len())?;
    let goal = find_goal(&state.db, account_id, goal_id).await?;
    require_not_archived(&goal)?;

    let txn = state.db.begin().await?;
    let (count, total) = replace_funding(&txn, account_id, goal.id, req.sources).await?;
    audit::Event::on(&ctx, "goal.funding_updated", Some(goal.id))
        .after(json!({ "sources": count, "monthlyTotal": total }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(goal_detail(&state, &ctx, goal).await?))
}

fn check_source_count(n: usize) -> ApiResult<()> {
    if n > MAX_SOURCES {
        return Err(invalid("sources", "too_many", format!("Al massimo {MAX_SOURCES} fonti")));
    }
    Ok(())
}

/// Validate and store the goal's funding sources inside `txn`, replacing the previous ones; returns how many were
/// stored and their monthly total. Any invalid source fails the whole call, so the caller's transaction rolls back.
async fn replace_funding(
    txn: &impl ConnectionTrait,
    account_id: Uuid,
    goal_id: Uuid,
    sources: Vec<FundingInput>,
) -> ApiResult<(usize, Decimal)> {
    // Serialise funding changes of the account's goals so two goals cannot over-book the same item concurrently.
    goals::Entity::find()
        .filter(goals::Column::AccountId.eq(account_id))
        .filter(goals::Column::ArchivedAt.is_null())
        .lock_exclusive()
        .all(txn)
        .await?;
    let booked = booked_by_other_goals(txn, account_id, goal_id).await?;

    let mut rows = Vec::with_capacity(sources.len());
    // Σ requested per plan item within this request.
    let mut requested: HashMap<Uuid, Decimal> = HashMap::new();
    for source in sources {
        if source.monthly_amount < Decimal::ZERO || source.monthly_amount > MAX_AMOUNT {
            return Err(invalid("monthlyAmount", "range", "L'importo mensile non può essere negativo"));
        }
        let label = match source.plan_item_id {
            Some(item_id) => {
                let (item, plan) = linkable_item(txn, account_id, item_id).await?;
                let available = item_amount(&item, &plan);
                let others = booked.get(&item_id).copied().unwrap_or_default();
                let free = (available - others).max(Decimal::ZERO);
                let total = requested.entry(item_id).or_default();
                *total += money(source.monthly_amount);
                if *total > free {
                    return Err(over_booked(&item.label, free));
                }
                source.label.unwrap_or(item.label)
            }
            None => source
                .label
                .ok_or_else(|| invalid("label", "required", "Dai un nome alla fonte non collegata al piano"))?,
        };
        rows.push((source.plan_item_id, label.trim().to_owned(), money(source.monthly_amount)));
    }

    goal_funding_sources::Entity::delete_many()
        .filter(goal_funding_sources::Column::GoalId.eq(goal_id))
        .exec(txn)
        .await?;
    for (plan_item_id, label, monthly_amount) in &rows {
        goal_funding_sources::ActiveModel {
            id: Set(Uuid::now_v7()),
            goal_id: Set(goal_id),
            plan_item_id: Set(*plan_item_id),
            label: Set(label.clone()),
            monthly_amount: Set(*monthly_amount),
        }
        .insert(txn)
        .await?;
    }
    Ok((rows.len(), rows.iter().map(|r| r.2).sum()))
}

/// The goal's contributions, newest first (at most 500).
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/goals/{goal_id}/contributions",
    operation_id = "listGoalContributions",
    tag = "goals",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("goal_id" = Uuid, Path, description = "Obiettivo"),
    ),
    responses(
        (status = 200, description = "Versamenti e prelievi, dal più recente", body = Vec<ContributionDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o obiettivo non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn list_contributions(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, goal_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<Vec<ContributionDto>>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let goal = find_goal(&state.db, account_id, goal_id).await?;
    let rows = goal_contributions::Entity::find()
        .filter(goal_contributions::Column::GoalId.eq(goal.id))
        .order_by_desc(goal_contributions::Column::Day)
        .order_by_desc(goal_contributions::Column::CreatedAt)
        .limit(500)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Record money put aside (or withdrawn). Reaching the target sets `achievedAt`; falling below clears it.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/goals/{goal_id}/contributions",
    operation_id = "addGoalContribution",
    tag = "goals",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("goal_id" = Uuid, Path, description = "Obiettivo"),
    ),
    request_body = NewContribution,
    responses(
        (status = 201, description = "Versamento registrato", body = ContributionResult),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o obiettivo non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "L'obiettivo è archiviato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Importo zero, prelievo oltre quanto messo da parte o versamento oltre il patrimonio libero del conto (`exceeds_wealth`)", body = crate::openapi::ErrorResponse),
    )
)]
async fn contribute(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, goal_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<NewContribution>,
) -> ApiResult<(StatusCode, Json<ContributionResult>)> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::GoalsEdit)?;
    ctx.require_writable()?;
    req.validate()?;
    let amount = money(req.amount);
    if amount.is_zero() || amount.abs() > MAX_AMOUNT {
        return Err(invalid("amount", "zero", "L'importo non può essere zero"));
    }
    let goal = find_goal(&state.db, account_id, goal_id).await?;
    require_not_archived(&goal)?;

    let txn = state.db.begin().await?;
    // Lock the goal so concurrent contributions add up.
    let goal =
        goals::Entity::find_by_id(goal.id).lock_exclusive().one(&txn).await?.ok_or(ApiError::NotFound("goal"))?;
    let saved = goal.saved_amount + amount;
    if saved < Decimal::ZERO {
        return Err(invalid(
            "amount",
            "exceeds_saved",
            format!("Non puoi prelevare più dei {} messi da parte", fmt::eur(goal.saved_amount)),
        ));
    }
    check_wealth(&txn, &ctx, account_id, "amount", amount).await?;
    let contribution = goal_contributions::ActiveModel {
        id: Set(Uuid::now_v7()),
        goal_id: Set(goal.id),
        day: Set(req.day.unwrap_or_else(|| Utc::now().date_naive())),
        amount: Set(amount),
        note: Set(req.note.filter(|n| !n.trim().is_empty())),
        created_by: Set(Some(ctx.person_id())),
        created_at: Set(Utc::now().into()),
        ..Default::default()
    }
    .insert(&txn)
    .await?;
    let achieved = achieved_at(&goal, saved, goal.target_amount);
    let just_reached = goal.achieved_at.is_none() && achieved.is_some();
    let mut am = goal.into_active_model();
    am.saved_amount = Set(saved);
    am.achieved_at = Set(achieved);
    let goal = am.update(&txn).await?;
    audit::Event::on(&ctx, "goal.contribution_added", Some(goal.id))
        .after(json!({ "amount": amount, "savedAmount": saved }))
        .record(&txn)
        .await?;
    if just_reached {
        audit::Event::on(&ctx, "goal.achieved", Some(goal.id)).after(&goal).record(&txn).await?;
    }
    txn.commit().await?;
    let goal = to_dtos(&state.db, vec![goal]).await?.pop().ok_or(ApiError::NotFound("goal"))?;
    Ok((StatusCode::CREATED, Json(ContributionResult { contribution: contribution.into(), goal })))
}

// ---------- helpers ----------

fn check_enum(field: &str, value: &str, allowed: &[&str]) -> ApiResult<()> {
    if allowed.contains(&value) {
        Ok(())
    } else {
        Err(invalid(field, "one_of", format!("Valore non valido: «{value}»")))
    }
}

fn check_target(v: Decimal) -> ApiResult<()> {
    if v <= Decimal::ZERO || v > MAX_AMOUNT {
        return Err(invalid("targetAmount", "range", "La cifra da raggiungere deve essere positiva"));
    }
    Ok(())
}

fn check_return(v: Decimal) -> ApiResult<()> {
    if v < Decimal::from(-10) || v > Decimal::from(30) {
        return Err(invalid("expectedReturnPct", "range", "Il rendimento atteso va da -10% a 30%"));
    }
    Ok(())
}

/// A deadline is a month, not in the past.
fn parse_deadline(s: Option<&str>) -> ApiResult<Option<NaiveDate>> {
    let Some(s) = s else { return Ok(None) };
    let d = month::parse(s)?;
    if d < month::current() {
        return Err(invalid("deadline", "past", "La scadenza non può essere nel passato"));
    }
    Ok(Some(d))
}

fn achieved_at(goal: &goals::Model, saved: Decimal, target: Decimal) -> Option<DateTime<FixedOffset>> {
    if saved >= target { Some(goal.achieved_at.unwrap_or_else(|| Utc::now().into())) } else { None }
}

fn require_not_archived(goal: &goals::Model) -> ApiResult<()> {
    if goal.archived_at.is_some() {
        Err(ApiError::Conflict("L'obiettivo è archiviato: si può solo consultare".into()))
    } else {
        Ok(())
    }
}

async fn find_goal(db: &impl ConnectionTrait, account_id: Uuid, goal_id: Uuid) -> ApiResult<goals::Model> {
    goals::Entity::find_by_id(goal_id)
        .filter(goals::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("goal"))
}

async fn load_goals(db: &impl ConnectionTrait, account_id: Uuid, archived: bool) -> ApiResult<Vec<goals::Model>> {
    let q = goals::Entity::find().filter(goals::Column::AccountId.eq(account_id));
    let q = if archived {
        q.filter(goals::Column::ArchivedAt.is_not_null())
    } else {
        q.filter(goals::Column::ArchivedAt.is_null())
    };
    Ok(q.order_by_asc(goals::Column::CreatedAt).all(db).await?)
}

async fn funding_of(
    db: &impl ConnectionTrait,
    goal_ids: Vec<Uuid>,
) -> ApiResult<HashMap<Uuid, Vec<goal_funding_sources::Model>>> {
    let mut out: HashMap<Uuid, Vec<_>> = HashMap::new();
    if goal_ids.is_empty() {
        return Ok(out);
    }
    for s in goal_funding_sources::Entity::find()
        .filter(goal_funding_sources::Column::GoalId.is_in(goal_ids))
        .order_by_asc(goal_funding_sources::Column::Id)
        .all(db)
        .await?
    {
        out.entry(s.goal_id).or_default().push(s);
    }
    Ok(out)
}

/// Σ monthly amount the account's other active goals earmark from each plan item.
async fn booked_by_other_goals(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    goal_id: Uuid,
) -> ApiResult<HashMap<Uuid, Decimal>> {
    let others: Vec<Uuid> =
        load_goals(db, account_id, false).await?.into_iter().map(|g| g.id).filter(|id| *id != goal_id).collect();
    let mut booked: HashMap<Uuid, Decimal> = HashMap::new();
    for s in funding_of(db, others).await?.into_values().flatten() {
        if let Some(item_id) = s.plan_item_id {
            *booked.entry(item_id).or_default() += s.monthly_amount;
        }
    }
    Ok(booked)
}

/// 422 for a source that would earmark more than what is left of a plan item.
fn over_booked(item_label: &str, free: Decimal) -> ApiError {
    let message = format!("Da «{item_label}» restano liberi {}", fmt::eur_month(free));
    ApiError::Validation(json!({
        "monthlyAmount": [{ "code": "exceeds_item", "message": message, "params": { "free": free } }]
    }))
}

fn item_amount(item: &plan_items::Model, plan: &plan_versions::Model) -> Decimal {
    crate::routes::plans::resolved_amount(item.pct, item.amount, plan.monthly_amount)
}

/// A plan item of the account's active or draft plan, or 422.
async fn linkable_item(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    item_id: Uuid,
) -> ApiResult<(plan_items::Model, plan_versions::Model)> {
    let not_linkable =
        || invalid("planItemId", "not_linkable", "Scegli una voce del piano attivo o della bozza di questo conto");
    let item = plan_items::Entity::find_by_id(item_id).one(db).await?.ok_or_else(not_linkable)?;
    let plan = plan_versions::Entity::find_by_id(item.plan_version_id)
        .filter(plan_versions::Column::AccountId.eq(account_id))
        .filter(plan_versions::Column::Status.is_in(["active", "draft"]))
        .one(db)
        .await?
        .ok_or_else(not_linkable)?;
    Ok((item, plan))
}

/// The target of each account's emergency-fund goals: `(months × monthly expenses, months)` from the account's risk
/// rule and budget (H4: one definition for Rischio and Obiettivi). Accounts without a budget are left out, so their
/// goal keeps its own target.
pub async fn emergency_targets(
    db: &impl ConnectionTrait,
    rows: &[goals::Model],
) -> ApiResult<HashMap<Uuid, (Decimal, Decimal)>> {
    let accounts: std::collections::BTreeSet<Uuid> =
        rows.iter().filter(|g| g.kind == EMERGENCY_FUND).map(|g| g.account_id).collect();
    let mut out = HashMap::new();
    for account_id in accounts {
        let (rules, _) = crate::routes::risk::load_rules(db, account_id).await?;
        let expenses = crate::routes::budget::monthly_expenses(db, account_id).await?;
        if let Some(target) = risk::emergency_target(rules.emergency_fund_months, expenses) {
            out.insert(account_id, (target, rules.emergency_fund_months));
        }
    }
    Ok(out)
}

/// The target a goal is measured against: its own, or the risk rule's for an emergency fund.
fn effective_target(g: &goals::Model, targets: &HashMap<Uuid, (Decimal, Decimal)>) -> Option<(Decimal, Decimal)> {
    if g.kind == EMERGENCY_FUND { targets.get(&g.account_id).copied() } else { None }
}

/// Monthly amount of each plan item (resolved against its version), by id.
async fn item_amounts(db: &impl ConnectionTrait, ids: Vec<Uuid>) -> ApiResult<HashMap<Uuid, Decimal>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let items = plan_items::Entity::find().filter(plan_items::Column::Id.is_in(ids)).all(db).await?;
    let plans: HashMap<Uuid, plan_versions::Model> = plan_versions::Entity::find()
        .filter(plan_versions::Column::Id.is_in(items.iter().map(|i| i.plan_version_id).collect::<Vec<_>>()))
        .all(db)
        .await?
        .into_iter()
        .map(|p| (p.id, p))
        .collect();
    Ok(items.iter().filter_map(|i| Some((i.id, item_amount(i, plans.get(&i.plan_version_id)?)))).collect())
}

async fn to_dtos(db: &impl ConnectionTrait, rows: Vec<goals::Model>) -> ApiResult<Vec<GoalDto>> {
    let mut funding = funding_of(db, rows.iter().map(|g| g.id).collect()).await?;
    let item_amounts = item_amounts(db, funding.values().flatten().filter_map(|s| s.plan_item_id).collect()).await?;
    let targets = emergency_targets(db, &rows).await?;
    let today = Utc::now().date_naive();
    Ok(rows
        .into_iter()
        .map(|g| {
            let sources = funding.remove(&g.id).unwrap_or_default();
            let monthly: Decimal = sources.iter().map(|s| s.monthly_amount).sum();
            let rule = effective_target(&g, &targets);
            let target = rule.map_or(g.target_amount, |(t, _)| t);
            // A rule-driven target can move above what was saved: reached only while saved ≥ target.
            let achieved_at = if rule.is_some() {
                (g.saved_amount >= target).then(|| achieved_at(&g, g.saved_amount, target)).flatten()
            } else {
                g.achieved_at
            };
            let projection = projection::project(
                &GoalInput {
                    saved: g.saved_amount,
                    target,
                    monthly,
                    expected_return_pct: g.expected_return_pct,
                    deadline: g.deadline,
                    achieved_on: achieved_at.map(|at| at.date_naive()),
                },
                today,
            );
            GoalDto {
                id: g.id,
                account_id: g.account_id,
                name: g.name,
                icon: g.icon,
                color: g.color,
                kind: g.kind,
                target_amount: target,
                target_source: if rule.is_some() { "emergency_rule" } else { "manual" },
                target_months: rule.map(|(_, m)| m),
                deadline: g.deadline,
                holding_policy: g.holding_policy,
                expected_return_pct: g.expected_return_pct,
                saved_amount: g.saved_amount,
                achieved_at,
                archived_at: g.archived_at,
                created_by: g.created_by,
                created_at: g.created_at,
                funding: sources
                    .into_iter()
                    .map(|s| FundingDto {
                        id: s.id,
                        item_amount: s.plan_item_id.and_then(|id| item_amounts.get(&id).copied()),
                        plan_item_id: s.plan_item_id,
                        label: s.label,
                        monthly_amount: s.monthly_amount,
                    })
                    .collect(),
                projection,
            }
        })
        .collect())
}

fn summary(goals: &[GoalDto]) -> Summary {
    Summary {
        total_saved: goals.iter().map(|g| g.saved_amount).sum(),
        total_monthly: goals.iter().map(|g| g.projection.monthly_funding).sum(),
        on_track: goals
            .iter()
            .filter(|g| matches!(g.projection.status, GoalStatus::Reached | GoalStatus::OnTrack))
            .count(),
        total: goals.len(),
    }
}

async fn goal_detail(state: &AppState, ctx: &AccountCtx, goal: goals::Model) -> ApiResult<GoalDetail> {
    let account_id = goal.account_id;
    let goal = to_dtos(&state.db, vec![goal]).await?.pop().ok_or(ApiError::NotFound("goal"))?;
    Ok(GoalDetail { goal, coherence: coherence(&state.db, account_id, ctx.can(Permission::BalanceView)).await? })
}

/// "Ogni euro ha un solo obiettivo": putting `adding` aside on a goal must fit in the account's patrimonio not yet
/// assigned to its active goals (422 `exceeds_wealth` on `field`). Amounts are named only with `balance.view`.
async fn check_wealth(
    db: &impl ConnectionTrait,
    ctx: &AccountCtx,
    account_id: Uuid,
    field: &str,
    adding: Decimal,
) -> ApiResult<()> {
    if adding <= Decimal::ZERO {
        return Ok(());
    }
    let earmarked: Decimal = load_goals(db, account_id, false).await?.iter().map(|g| g.saved_amount).sum();
    let wealth = valuation::load(db, account_id).await?.total();
    let free = (wealth - earmarked).max(Decimal::ZERO);
    if adding <= free {
        return Ok(());
    }
    let message = if !ctx.can(Permission::BalanceView) {
        "Supera il patrimonio del conto non ancora assegnato ad altri obiettivi: ogni euro può avere un solo obiettivo"
            .to_owned()
    } else if free.is_zero() {
        format!(
            "Il patrimonio del conto ({}) è già tutto assegnato agli obiettivi: ogni euro può avere un solo obiettivo",
            fmt::eur(wealth)
        )
    } else {
        format!(
            "Puoi mettere da parte al massimo {}: il patrimonio del conto vale {} e gli obiettivi ne hanno già {}",
            fmt::eur(free),
            fmt::eur(wealth),
            fmt::eur(earmarked)
        )
    };
    Err(invalid(field, "exceeds_wealth", message))
}

/// Goal funding of the account against its active plan (D6), and money put aside against its patrimonio. Amounts
/// of the patrimonio are left out unless `show_wealth` (the caller has `balance.view`).
pub async fn coherence(db: &impl ConnectionTrait, account_id: Uuid, show_wealth: bool) -> ApiResult<Coherence> {
    let active_goals = load_goals(db, account_id, false).await?;
    let earmarked: Decimal = active_goals.iter().map(|g| g.saved_amount).sum();
    let wealth = valuation::load(db, account_id).await?.total();
    let names: HashMap<Uuid, String> = active_goals.iter().map(|g| (g.id, g.name.clone())).collect();
    let sources: Vec<goal_funding_sources::Model> =
        funding_of(db, names.keys().copied().collect()).await?.into_values().flatten().collect();
    let funding_total: Decimal = sources.iter().map(|s| s.monthly_amount).sum();

    let plan = crate::routes::plans::active_plan(db, account_id).await?;
    let items: HashMap<Uuid, plan_items::Model> = match &plan {
        Some(p) => crate::routes::plans::load_items(db, p.id).await?.into_iter().map(|i| (i.id, i)).collect(),
        None => HashMap::new(),
    };

    let mut warnings = Vec::new();
    match &plan {
        None if funding_total > Decimal::ZERO => warnings.push(CoherenceWarning {
            code: "no_active_plan",
            message: "Gli obiettivi sono finanziati ma il conto non ha un piano attivo".into(),
            plan_item_id: None,
            goal_ids: active_goals.iter().map(|g| g.id).collect(),
            excess: Some(funding_total),
        }),
        Some(p) if funding_total > p.monthly_amount => warnings.push(CoherenceWarning {
            code: "funding_exceeds_plan",
            message: format!(
                "Gli obiettivi prenotano {} ma il piano ne mette da parte {}",
                fmt::eur_month(funding_total),
                fmt::eur_month(p.monthly_amount)
            ),
            plan_item_id: None,
            goal_ids: active_goals.iter().map(|g| g.id).collect(),
            excess: Some(funding_total - p.monthly_amount),
        }),
        _ => {}
    }

    let mut per_item: HashMap<Uuid, (Decimal, Vec<Uuid>)> = HashMap::new();
    let mut stale: Vec<&goal_funding_sources::Model> = Vec::new();
    for s in &sources {
        let Some(item_id) = s.plan_item_id else { continue };
        if items.contains_key(&item_id) {
            let entry = per_item.entry(item_id).or_default();
            entry.0 += s.monthly_amount;
            entry.1.push(s.goal_id);
        } else {
            stale.push(s);
        }
    }
    if let Some(p) = &plan {
        let mut over: Vec<_> = per_item
            .into_iter()
            .filter_map(|(item_id, (sum, goal_ids))| {
                let item = items.get(&item_id)?;
                let available = item_amount(item, p);
                (sum > available).then(|| CoherenceWarning {
                    code: "funding_exceeds_item",
                    message: format!(
                        "Gli obiettivi prenotano {} da «{}», che vale {}",
                        fmt::eur_month(sum),
                        item.label,
                        fmt::eur_month(available)
                    ),
                    plan_item_id: Some(item_id),
                    goal_ids,
                    excess: Some(sum - available),
                })
            })
            .collect();
        over.sort_by_key(|a| a.plan_item_id);
        warnings.extend(over);
    }
    for s in stale {
        warnings.push(CoherenceWarning {
            code: "source_not_in_active_plan",
            message: format!(
                "La fonte «{}» di «{}» non è una voce del piano attivo",
                s.label,
                names.get(&s.goal_id).cloned().unwrap_or_default()
            ),
            plan_item_id: s.plan_item_id,
            goal_ids: vec![s.goal_id],
            excess: None,
        });
    }
    if earmarked > wealth {
        warnings.push(CoherenceWarning {
            code: "saved_exceeds_wealth",
            message: if show_wealth {
                format!(
                    "Gli obiettivi hanno messo da parte {}, ma il patrimonio del conto vale {}: ogni euro può avere un solo obiettivo",
                    fmt::eur(earmarked),
                    fmt::eur(wealth)
                )
            } else {
                "Gli obiettivi hanno messo da parte più del patrimonio del conto: ogni euro può avere un solo obiettivo"
                    .into()
            },
            plan_item_id: None,
            goal_ids: active_goals.iter().filter(|g| g.saved_amount > Decimal::ZERO).map(|g| g.id).collect(),
            excess: show_wealth.then(|| earmarked - wealth),
        });
    }

    Ok(Coherence {
        plan_id: plan.as_ref().map(|p| p.id),
        plan_monthly_amount: plan.as_ref().map(|p| p.monthly_amount),
        funding_total,
        unearmarked: plan.as_ref().map(|p| (p.monthly_amount - funding_total).max(Decimal::ZERO)),
        earmarked,
        wealth: show_wealth.then_some(wealth),
        free_wealth: show_wealth.then(|| (wealth - earmarked).max(Decimal::ZERO)),
        warnings,
    })
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]). Filled in module by module.
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(
            household_goals,
            list,
            create,
            detail,
            update,
            remove,
            archive,
            put_funding,
            list_contributions,
            contribute,
        ),
        components(schemas(
            FundingDto,
            GoalDto,
            CoherenceWarning,
            Coherence,
            Summary,
            GoalList,
            GoalDetail,
            AccountGoals,
            HouseholdGoals,
            ContributionDto,
            ContributionResult,
            CreateGoal,
            UpdateGoal,
            FundingInput,
            PutFunding,
            NewContribution,
            Projection,
            GoalStatus,
        ))
    )]
    struct Doc;
    Doc::openapi()
}
