//! Risk rules and the risk report (2.4 Rischio): `/accounts/{id}/risk/**`.
//!
//! - Rules are per account ([`crate::domain::risk`]): reading them needs `account.view`, changing them
//!   `account.manage` (like the account's other settings) on a writable account. They apply at once and are logged.
//! - An account without saved rules follows the recommended defaults; `DELETE …/risk/rules` goes back to them.
//! - The report evaluates the rules on live holdings, the budget's monthly expenses and the emergency-fund goal.

use std::collections::{BTreeMap, HashSet};

use axum::{Json, Router, extract::State, routing::get};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{goals, persons, risk_role_limits, risk_settings};
use rust_decimal::{Decimal, RoundingStrategy};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

use crate::{
    audit,
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    domain::{
        category,
        risk::{self, Emergency, EmergencyInput, Exposure, HoldingInput, RuleCheck, Rules, Score},
        valuation,
    },
    error::{ApiError, ApiResult},
    extract::Path,
    routes::{budget, households::PersonRef},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/risk", get(report))
        .route("/accounts/{account_id}/risk/rules", get(get_rules).put(put_rules).delete(reset_rules))
}

// ---------- DTOs ----------

/// The limit of one category role.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RiskRoleLimit)]
pub struct RoleLimitDto {
    /// `cash`, `equity`, `bond`, `thematic`, `crypto`, `trading`, `commodity`, `real_estate`, `other`.
    #[schema(example = "crypto")]
    pub role: String,
    #[schema(example = "Crypto")]
    pub label: String,
    /// Largest share of the account, in percentage points; `null` = no limit.
    pub max_pct: Option<Decimal>,
    /// The recommended limit (`null` = none recommended).
    pub default_max_pct: Option<Decimal>,
}

/// The recommended values, for "Ripristina predefiniti".
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RiskRuleDefaults)]
pub struct DefaultsDto {
    pub emergency_fund_months: Decimal,
    pub max_single_holding_pct: Option<Decimal>,
    pub profile_min: Decimal,
    pub profile_max: Decimal,
}

/// The account's risk rules.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RiskRules {
    /// No rules saved: the account follows the recommended ones.
    pub is_default: bool,
    /// Months of expenses (average fixed costs + variable budget) the emergency fund should cover, 0–36. Also the
    /// target of the account's emergency-fund goal.
    pub emergency_fund_months: Decimal,
    /// Largest share one holding may have; `null` = no limit.
    pub max_single_holding_pct: Option<Decimal>,
    /// Risk score range (0–10) the user aims for.
    pub profile_min: Decimal,
    pub profile_max: Decimal,
    /// Every role, in picker order.
    pub role_limits: Vec<RoleLimitDto>,
    pub defaults: DefaultsDto,
    pub updated_at: Option<DateTime<FixedOffset>>,
    pub updated_by: Option<PersonRef>,
    /// The caller may change them (`account.manage` on a writable account).
    pub can_edit: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RiskRoleLimitInput)]
pub struct RoleLimitInput {
    #[schema(example = "crypto")]
    pub role: String,
    /// 0–100; `null` = no limit.
    pub max_pct: Option<Decimal>,
}

/// The full set of rules (a role left out has no limit).
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PutRiskRules {
    /// 0–36 months.
    #[schema(example = 6)]
    pub emergency_fund_months: Decimal,
    /// 0–100; `null` = no limit.
    pub max_single_holding_pct: Option<Decimal>,
    /// 0–10, not above `profileMax`.
    #[schema(example = 4)]
    pub profile_min: Decimal,
    #[schema(example = 6)]
    pub profile_max: Decimal,
    #[serde(default)]
    pub role_limits: Vec<RoleLimitInput>,
}

/// 2.4 Rischio: score, exposure per role, emergency fund and every rule checked.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RiskReport {
    pub rules: RiskRules,
    /// Value of the open holdings.
    pub total: Decimal,
    pub score: Score,
    /// Every role held or limited, biggest first; one decimal.
    pub exposure: Vec<Exposure>,
    pub emergency: Emergency,
    /// Emergency fund, single holding, then role limits.
    pub checks: Vec<RuleCheck>,
}

// ---------- handlers ----------

/// Evaluate the account's risk rules on its live holdings, budget and emergency-fund goal.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/risk",
    operation_id = "getRiskReport",
    tag = "risk",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Rapporto di rischio", body = RiskReport),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `balance.view` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn report(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<RiskReport>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    ctx.require(Permission::BalanceView)?;
    let (rules, saved) = load_rules(&state.db, account_id).await?;
    let valuation = valuation::load(&state.db, account_id).await?;
    let categories: std::collections::HashMap<Uuid, _> = valuation.categories.iter().map(|c| (c.id, c)).collect();
    let holdings: Vec<HoldingInput> = valuation
        .holdings
        .iter()
        .filter(|(_, v)| *v > Decimal::ZERO)
        .map(|(h, value)| {
            let cat = categories.get(&h.category_id);
            HoldingInput {
                name: h.name.clone(),
                role: cat.map_or_else(|| category::OTHER.to_owned(), |c| c.role.clone()),
                category_key: cat.map(|c| c.key.clone()).unwrap_or_default(),
                category_label: cat.map_or_else(|| "Altro".to_owned(), |c| c.label.clone()),
                value: *value,
            }
        })
        .collect();
    let emergency = emergency_input(&state.db, account_id).await?;
    let r = risk::evaluate(&rules, &holdings, &emergency);
    Ok(Json(RiskReport {
        rules: rules_dto(&state.db, &ctx, &rules, saved.as_ref()).await?,
        total: r.total,
        score: r.score,
        exposure: r.exposure,
        emergency: r.emergency,
        checks: r.checks,
    }))
}

/// The account's risk rules (the recommended ones when none are saved).
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/risk/rules",
    operation_id = "getRiskRules",
    tag = "risk",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Regole di rischio", body = RiskRules),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn get_rules(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<RiskRules>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let (rules, saved) = load_rules(&state.db, account_id).await?;
    Ok(Json(rules_dto(&state.db, &ctx, &rules, saved.as_ref()).await?))
}

/// Replace the account's risk rules. A role left out of `roleLimits` (or with `maxPct: null`) has no limit.
#[utoipa::path(
    put,
    path = "/accounts/{account_id}/risk/rules",
    operation_id = "putRiskRules",
    tag = "risk",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = PutRiskRules,
    responses(
        (status = 200, description = "Regole salvate", body = RiskRules),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.manage` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Valori fuori intervallo o tipo di categoria non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn put_rules(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<PutRiskRules>,
) -> ApiResult<Json<RiskRules>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountManage)?;
    ctx.require_writable()?;
    let rules = validate(req)?;

    let txn = state.db.begin().await?;
    let (before, _) = load_rules(&txn, account_id).await?;
    risk_role_limits::Entity::delete_many()
        .filter(risk_role_limits::Column::AccountId.eq(account_id))
        .exec(&txn)
        .await?;
    risk_settings::Entity::delete_by_id(account_id).exec(&txn).await?;
    let saved = risk_settings::ActiveModel {
        account_id: Set(account_id),
        emergency_fund_months: Set(rules.emergency_fund_months),
        max_single_holding_pct: Set(rules.max_single_holding_pct),
        profile_min: Set(rules.profile_min),
        profile_max: Set(rules.profile_max),
        updated_by: Set(Some(ctx.person_id())),
        updated_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    for (role, max_pct) in &rules.role_limits {
        risk_role_limits::ActiveModel { account_id: Set(account_id), role: Set(role.clone()), max_pct: Set(*max_pct) }
            .insert(&txn)
            .await?;
    }
    audit::Event::on(&ctx, "risk.rules_updated", Some(account_id))
        .before(audit_view(&before))
        .after(audit_view(&rules))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(rules_dto(&state.db, &ctx, &rules, Some(&saved)).await?))
}

/// Go back to the recommended rules ("Ripristina predefiniti").
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/risk/rules",
    operation_id = "resetRiskRules",
    tag = "risk",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Regole consigliate ripristinate", body = RiskRules),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `account.manage` mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Conto chiuso", body = crate::openapi::ErrorResponse),
    )
)]
async fn reset_rules(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<RiskRules>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountManage)?;
    ctx.require_writable()?;
    let txn = state.db.begin().await?;
    let (before, saved) = load_rules(&txn, account_id).await?;
    if saved.is_some() {
        // Role limits cascade.
        risk_settings::Entity::delete_by_id(account_id).exec(&txn).await?;
        audit::Event::on(&ctx, "risk.rules_reset", Some(account_id)).before(audit_view(&before)).record(&txn).await?;
    }
    txn.commit().await?;
    let rules = risk::defaults();
    Ok(Json(rules_dto(&state.db, &ctx, &rules, None).await?))
}

// ---------- helpers ----------

/// The account's rules and the saved row (`None` = recommended defaults).
pub async fn load_rules(
    db: &impl ConnectionTrait,
    account_id: Uuid,
) -> ApiResult<(Rules, Option<risk_settings::Model>)> {
    let Some(saved) = risk_settings::Entity::find_by_id(account_id).one(db).await? else {
        return Ok((risk::defaults(), None));
    };
    let role_limits: BTreeMap<String, Decimal> = risk_role_limits::Entity::find()
        .filter(risk_role_limits::Column::AccountId.eq(account_id))
        .all(db)
        .await?
        .into_iter()
        .map(|l| (l.role, l.max_pct.normalize()))
        .collect();
    let rules = Rules {
        emergency_fund_months: saved.emergency_fund_months.normalize(),
        max_single_holding_pct: saved.max_single_holding_pct.map(|v| v.normalize()),
        profile_min: saved.profile_min.normalize(),
        profile_max: saved.profile_max.normalize(),
        role_limits,
    };
    Ok((rules, Some(saved)))
}

/// Monthly expenses and the account's emergency-fund goal(s), for the emergency-fund rule.
pub async fn emergency_input(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<EmergencyInput> {
    let monthly_expenses = budget::monthly_expenses(db, account_id).await?;
    let funds = goals::Entity::find()
        .filter(goals::Column::AccountId.eq(account_id))
        .filter(goals::Column::Kind.eq("emergency_fund"))
        .filter(goals::Column::ArchivedAt.is_null())
        .order_by_asc(goals::Column::CreatedAt)
        .all(db)
        .await?;
    let goal = funds.first().map(|g| (g.id, g.name.clone(), funds.iter().map(|f| f.saved_amount).sum()));
    Ok(EmergencyInput { monthly_expenses, goal })
}

fn round(v: Decimal, dp: u32) -> Decimal {
    v.round_dp_with_strategy(dp, RoundingStrategy::MidpointAwayFromZero).normalize()
}

fn invalid(field: &str, code: &str, message: impl Into<String>) -> ApiError {
    ApiError::Validation(json!({ field: [{ "code": code, "message": message.into() }] }))
}

fn check_pct(field: &str, v: Decimal) -> ApiResult<Decimal> {
    if v < Decimal::ZERO || v > Decimal::ONE_HUNDRED {
        return Err(invalid(field, "range", "Il limite va da 0% a 100%"));
    }
    Ok(round(v, 1))
}

fn validate(req: PutRiskRules) -> ApiResult<Rules> {
    if req.emergency_fund_months < Decimal::ZERO || req.emergency_fund_months > risk::MAX_EMERGENCY_MONTHS {
        return Err(invalid("emergencyFundMonths", "range", "Il fondo emergenza va da 0 a 36 mesi di spese"));
    }
    let max_single_holding_pct = req.max_single_holding_pct.map(|v| check_pct("maxSingleHoldingPct", v)).transpose()?;
    for (field, v) in [("profileMin", req.profile_min), ("profileMax", req.profile_max)] {
        if v < Decimal::ZERO || v > risk::MAX_SCORE {
            return Err(invalid(field, "range", "Il profilo di rischio va da 0 a 10"));
        }
    }
    if req.profile_min > req.profile_max {
        return Err(invalid("profileMin", "order", "Il minimo del profilo non può superare il massimo"));
    }
    let mut seen = HashSet::new();
    let mut role_limits = BTreeMap::new();
    for l in req.role_limits {
        if !category::is_role(&l.role) {
            return Err(invalid("roleLimits", "unknown_role", format!("Tipo di categoria non valido: «{}»", l.role)));
        }
        if !seen.insert(l.role.clone()) {
            return Err(invalid("roleLimits", "duplicate", format!("Il tipo «{}» compare due volte", l.role)));
        }
        if let Some(max) = l.max_pct {
            role_limits.insert(l.role, check_pct("roleLimits", max)?);
        }
    }
    Ok(Rules {
        emergency_fund_months: round(req.emergency_fund_months, 1),
        max_single_holding_pct,
        profile_min: round(req.profile_min, 1),
        profile_max: round(req.profile_max, 1),
        role_limits,
    })
}

fn audit_view(r: &Rules) -> serde_json::Value {
    json!({
        "emergencyFundMonths": r.emergency_fund_months,
        "maxSingleHoldingPct": r.max_single_holding_pct,
        "profileMin": r.profile_min,
        "profileMax": r.profile_max,
        "roleLimits": r.role_limits,
    })
}

async fn rules_dto(
    db: &impl ConnectionTrait,
    ctx: &AccountCtx,
    rules: &Rules,
    saved: Option<&risk_settings::Model>,
) -> ApiResult<RiskRules> {
    let defaults = risk::defaults();
    let updated_by = match saved.and_then(|s| s.updated_by) {
        Some(id) => persons::Entity::find_by_id(id).one(db).await?.as_ref().map(PersonRef::from),
        None => None,
    };
    Ok(RiskRules {
        is_default: saved.is_none(),
        emergency_fund_months: rules.emergency_fund_months,
        max_single_holding_pct: rules.max_single_holding_pct,
        profile_min: rules.profile_min,
        profile_max: rules.profile_max,
        role_limits: category::ROLES
            .iter()
            .map(|r| RoleLimitDto {
                role: (*r).to_owned(),
                label: risk::role_label(r).to_owned(),
                max_pct: rules.role_limits.get(*r).copied(),
                default_max_pct: risk::default_role_limit(r),
            })
            .collect(),
        defaults: DefaultsDto {
            emergency_fund_months: defaults.emergency_fund_months,
            max_single_holding_pct: defaults.max_single_holding_pct,
            profile_min: defaults.profile_min,
            profile_max: defaults.profile_max,
        },
        updated_at: saved.map(|s| s.updated_at),
        updated_by,
        can_edit: ctx.can(Permission::AccountManage) && ctx.require_writable().is_ok(),
    })
}

/// This module's part of the OpenAPI document (merged in [`crate::openapi::spec`]).
pub fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(report, get_rules, put_rules, reset_rules),
        components(schemas(
            RiskReport,
            RiskRules,
            RoleLimitDto,
            DefaultsDto,
            PutRiskRules,
            RoleLimitInput,
            Score,
            Exposure,
            Emergency,
            RuleCheck,
            risk::EmergencySource,
        ))
    )]
    struct Doc;
    Doc::openapi()
}
