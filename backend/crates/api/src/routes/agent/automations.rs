//! `/agent/automations`: rules the agent follows (7.1 list and switches, 7.11 creation, "Prova ora").

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{automations, instruments};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    engine::{CategoryRef, InstrumentRef, ParseOutcome, ParseRequest},
    parse,
    rules::{self, ActionSpec, NotifySpec, Rule, RuleSummary, TriggerSpec},
    runs::{self, RunDetail, RunSpec},
    shared::{self, AgentScope, validation},
};
use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/automations", get(list).post(create))
        .route("/agent/automations/parse", post(parse_text))
        .route("/agent/automations/{id}", get(detail).patch(update).delete(remove))
        .route("/agent/automations/{id}/toggle", post(toggle))
        .route("/agent/automations/{id}/run", post(run_now))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(list, create, parse_text, detail, update, remove, toggle, run_now),
        components(schemas(
            AutomationDto,
            CreateAutomation,
            ParseAutomation,
            DraftDto,
            UpdateAutomation,
            TriggerSpec,
            ActionSpec,
            NotifySpec,
            RuleSummary,
            rules::Weekday,
            rules::PriceCondition,
            rules::Impact,
            rules::ReportKind,
            rules::NotifyChannel,
            rules::QuietFallback,
        ))
    )]
    struct Doc;
    Doc::openapi()
}

// ---------- DTOs ----------

/// A rule the agent follows: QUANDO (`trigger`), FA (`action`), AVVISA (`notify`).
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Automation)]
pub struct AutomationDto {
    pub id: Uuid,
    /// The account the rule is about; `null` for household-wide rules.
    pub account_id: Option<Uuid>,
    pub owner_person_id: Uuid,
    pub name: String,
    /// The sentence the rule came from.
    pub prompt: String,
    #[schema(value_type = TriggerSpec)]
    pub trigger: Value,
    #[schema(value_type = ActionSpec)]
    pub action: Value,
    #[schema(value_type = NotifySpec)]
    pub notify: Value,
    /// Italian labels of the QUANDO / FA / AVVISA blocks (`null` if the stored rule no longer validates).
    #[schema(value_type = Option<RuleSummary>)]
    pub summary: Value,
    pub enabled: bool,
    pub last_run_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
}

fn to_dto(a: automations::Model) -> AutomationDto {
    let summary = rules::parse_rule(&a.trigger, &a.action, Some(&a.notify), a.account_id.is_some())
        .map(|r| r.describe())
        .unwrap_or(Value::Null);
    AutomationDto {
        id: a.id,
        account_id: a.account_id,
        owner_person_id: a.owner_person_id,
        name: a.name,
        prompt: a.prompt,
        trigger: a.trigger,
        action: a.action,
        notify: a.notify,
        summary,
        enabled: a.enabled,
        last_run_at: a.last_run_at,
        created_at: a.created_at,
    }
}

/// A new rule. Actions that would move money or place orders are refused (422 on `action`).
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateAutomation {
    /// Needed by `weight_drift` triggers and `suggest_rebalance` actions; needs `agent.use` on the account.
    pub account_id: Option<Uuid>,
    #[validate(length(min = 1, max = 80, message = "Il nome deve avere da 1 a 80 caratteri"))]
    #[schema(min_length = 1, max_length = 80, example = "Report del mattino")]
    pub name: String,
    #[validate(length(max = 2000, message = "La richiesta può avere al massimo 2000 caratteri"))]
    #[serde(default)]
    #[schema(max_length = 2000)]
    pub prompt: String,
    #[schema(value_type = TriggerSpec)]
    pub trigger: Value,
    #[schema(value_type = ActionSpec)]
    pub action: Value,
    /// Defaults: push, no line limit, morning report during quiet hours.
    #[schema(value_type = Option<NotifySpec>)]
    pub notify: Option<Value>,
    /// Defaults to `true`.
    pub enabled: Option<bool>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = ParseAutomationRequest)]
pub struct ParseAutomation {
    #[validate(length(min = 1, max = 500, message = "La frase deve avere da 1 a 500 caratteri"))]
    #[schema(min_length = 1, max_length = 500, example = "Ogni mattina alle 7 mandami un riepilogo in 3 righe")]
    pub text: String,
    /// Account the rule is about; defaults to the active account.
    pub account_id: Option<Uuid>,
}

/// A validated automation the person can save as it is (`POST /agent/automations` with these fields).
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AutomationDraft)]
pub struct DraftDto {
    pub name: String,
    pub account_id: Option<Uuid>,
    /// The sentence, kept as the automation's prompt.
    pub prompt: String,
    #[schema(value_type = TriggerSpec)]
    pub trigger: Value,
    #[schema(value_type = ActionSpec)]
    pub action: Value,
    #[schema(value_type = NotifySpec)]
    pub notify: Value,
    /// Italian labels of the QUANDO / FA / AVVISA blocks.
    #[schema(value_type = RuleSummary)]
    pub summary: Value,
    /// What understanding the sentence cost (0 when the keyword rules answered).
    pub cost_eur: rust_decimal::Decimal,
}

/// Rule changes; absent fields are kept. The blocks are validated again as a whole.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateAutomation {
    #[validate(length(min = 1, max = 80, message = "Il nome deve avere da 1 a 80 caratteri"))]
    #[schema(min_length = 1, max_length = 80)]
    pub name: Option<String>,
    #[validate(length(max = 2000, message = "La richiesta può avere al massimo 2000 caratteri"))]
    #[schema(max_length = 2000)]
    pub prompt: Option<String>,
    #[schema(value_type = Option<TriggerSpec>)]
    pub trigger: Option<Value>,
    #[schema(value_type = Option<ActionSpec>)]
    pub action: Option<Value>,
    #[schema(value_type = Option<NotifySpec>)]
    pub notify: Option<Value>,
    pub enabled: Option<bool>,
}

// ---------- handlers ----------

/// The household's automations the caller can see (household-wide ones and those on accounts with `agent.use`).
#[utoipa::path(
    get,
    path = "/agent/automations",
    operation_id = "listAutomations",
    tag = "agent",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Automazioni visibili", body = [AutomationDto]),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<AutomationDto>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let rows = automations::Entity::find()
        .filter(automations::Column::HouseholdId.eq(scope.household_id()))
        .filter(scope.visible_condition(automations::Column::AccountId))
        .order_by_asc(automations::Column::CreatedAt)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(to_dto).collect()))
}

/// Create an automation owned by the caller.
#[utoipa::path(
    post,
    path = "/agent/automations",
    operation_id = "createAutomation",
    tag = "agent",
    security(("bearer" = [])),
    request_body = CreateAutomation,
    responses(
        (status = 201, description = "Automazione creata", body = AutomationDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `agent.use` mancante sul conto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il conto è chiuso", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Regola non valida, azione che muove denaro o strumento sconosciuto", body = crate::openapi::ErrorResponse),
    )
)]
async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateAutomation>,
) -> ApiResult<(StatusCode, Json<AutomationDto>)> {
    req.validate()?;
    let scope = shared::scope(&state.db, &user).await?;
    if let Some(id) = req.account_id {
        let ctx = shared::agent_account(&state.db, &user, &scope, id).await?;
        ctx.require_writable()?;
    }
    let rule = rules::parse_rule(&req.trigger, &req.action, req.notify.as_ref(), req.account_id.is_some())?;
    check_instruments(&state.db, &rule).await?;

    let txn = state.db.begin().await?;
    let saved = automations::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(scope.household_id()),
        account_id: Set(req.account_id),
        owner_person_id: Set(scope.person_id()),
        name: Set(req.name.trim().to_owned()),
        prompt: Set(req.prompt),
        trigger: Set(rule.trigger_json()),
        action: Set(rule.action_json()),
        notify: Set(rule.notify_json()),
        enabled: Set(req.enabled.unwrap_or(true)),
        last_run_at: Set(None),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    let dto = to_dto(saved);
    shared::audit_household(
        &txn,
        &scope,
        dto.account_id,
        "agent.automation_created",
        Some(dto.id),
        serde_json::to_value(&dto).ok(),
    )
    .await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

#[utoipa::path(
    get,
    path = "/agent/automations/{id}",
    operation_id = "getAutomation",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Automazione")),
    responses(
        (status = 200, description = "Automazione", body = AutomationDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Automazione non trovata", body = crate::openapi::ErrorResponse),
    )
)]
async fn detail(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<AutomationDto>> {
    let scope = shared::scope(&state.db, &user).await?;
    Ok(Json(to_dto(find(&state.db, &scope, id).await?)))
}

/// Edit an automation: its owner or a household admin.
#[utoipa::path(
    patch,
    path = "/agent/automations/{id}",
    operation_id = "updateAutomation",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Automazione")),
    request_body = UpdateAutomation,
    responses(
        (status = 200, description = "Automazione aggiornata", body = AutomationDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`automation.owner`: solo chi l'ha creata o un titolare", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Automazione non trovata", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Regola non valida, azione che muove denaro o strumento sconosciuto", body = crate::openapi::ErrorResponse),
    )
)]
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateAutomation>,
) -> ApiResult<Json<AutomationDto>> {
    req.validate()?;
    let scope = shared::scope(&state.db, &user).await?;
    let current = find(&state.db, &scope, id).await?;
    require_manager(&scope, &current)?;
    let before = to_dto(current.clone());

    let trigger = req.trigger.as_ref().unwrap_or(&current.trigger);
    let action = req.action.as_ref().unwrap_or(&current.action);
    let notify = req.notify.as_ref().unwrap_or(&current.notify);
    let rule = rules::parse_rule(trigger, action, Some(notify), current.account_id.is_some())?;
    check_instruments(&state.db, &rule).await?;

    let mut am = current.into_active_model();
    if let Some(name) = req.name {
        am.name = Set(name.trim().to_owned());
    }
    if let Some(prompt) = req.prompt {
        am.prompt = Set(prompt);
    }
    if let Some(enabled) = req.enabled {
        am.enabled = Set(enabled);
    }
    am.trigger = Set(rule.trigger_json());
    am.action = Set(rule.action_json());
    am.notify = Set(rule.notify_json());

    let txn = state.db.begin().await?;
    let dto = to_dto(am.update(&txn).await?);
    record_change(&txn, &scope, "agent.automation_updated", &before, Some(&dto)).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete an automation: its owner or a household admin.
#[utoipa::path(
    delete,
    path = "/agent/automations/{id}",
    operation_id = "deleteAutomation",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Automazione")),
    responses(
        (status = 204, description = "Automazione eliminata"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`automation.owner`: solo chi l'ha creata o un titolare", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Automazione non trovata", body = crate::openapi::ErrorResponse),
    )
)]
async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let scope = shared::scope(&state.db, &user).await?;
    let current = find(&state.db, &scope, id).await?;
    require_manager(&scope, &current)?;
    let before = to_dto(current.clone());
    let txn = state.db.begin().await?;
    automations::Entity::delete_by_id(current.id).exec(&txn).await?;
    record_change(&txn, &scope, "agent.automation_deleted", &before, None).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Switch an automation on or off: its owner or a household admin.
#[utoipa::path(
    post,
    path = "/agent/automations/{id}/toggle",
    operation_id = "toggleAutomation",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Automazione")),
    responses(
        (status = 200, description = "Automazione accesa o spenta", body = AutomationDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`automation.owner`: solo chi l'ha creata o un titolare", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Automazione non trovata", body = crate::openapi::ErrorResponse),
    )
)]
async fn toggle(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<AutomationDto>> {
    let scope = shared::scope(&state.db, &user).await?;
    let current = find(&state.db, &scope, id).await?;
    require_manager(&scope, &current)?;
    let before = to_dto(current.clone());
    let enabled = !current.enabled;
    let mut am = current.into_active_model();
    am.enabled = Set(enabled);
    let txn = state.db.begin().await?;
    let dto = to_dto(am.update(&txn).await?);
    record_change(&txn, &scope, "agent.automation_toggled", &before, Some(&dto)).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// "Prova ora": run the automation once through the engine, with the caller's permissions.
#[utoipa::path(
    post,
    path = "/agent/automations/{id}/run",
    operation_id = "runAutomation",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Automazione")),
    responses(
        (status = 201, description = "Esecuzione completata", body = RunDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `agent.use` mancante sul conto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Automazione non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Agente in pausa o budget AI del mese esaurito", body = crate::openapi::ErrorResponse),
        (status = 422, description = "La regola salvata non è più valida", body = crate::openapi::ErrorResponse),
    )
)]
async fn run_now(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<(StatusCode, Json<RunDetail>)> {
    let scope = shared::scope(&state.db, &user).await?;
    let automation = find(&state.db, &scope, id).await?;
    let rule = rules::parse_rule(
        &automation.trigger,
        &automation.action,
        Some(&automation.notify),
        automation.account_id.is_some(),
    )?;
    let account = match automation.account_id {
        Some(account_id) => {
            let ctx = shared::agent_account(&state.db, &user, &scope, account_id).await?;
            Some((ctx.account.clone(), ctx.permissions.clone()))
        }
        None => shared::default_account(&state.db, &scope).await?.map(|a| (a.account, a.permissions)),
    };
    let spec = RunSpec {
        trigger_label: format!("Automazione «{}»", automation.name),
        account,
        automation: Some((&automation, rule)),
    };
    let detail = runs::execute(&state, &scope, spec, None).await?;
    Ok((StatusCode::CREATED, Json(detail)))
}

/// 7.11 "Sto capendo cosa vuoi…": turn a sentence into a validated draft. Nothing is saved; the person reviews
/// the blocks and saves them with `POST /agent/automations`.
#[utoipa::path(
    post,
    path = "/agent/automations/parse",
    operation_id = "parseAutomation",
    tag = "agent",
    security(("bearer" = [])),
    request_body = ParseAutomation,
    responses(
        (status = 200, description = "Bozza da rivedere e salvare", body = DraftDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `agent.use` mancante sul conto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Budget AI del mese esaurito", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Frase vuota, troppo lunga o non compresa", body = crate::openapi::ErrorResponse),
    )
)]
async fn parse_text(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<ParseAutomation>,
) -> ApiResult<Json<DraftDto>> {
    req.validate()?;
    let text = req.text.trim().to_owned();
    if text.is_empty() {
        return Err(validation("text", "Scrivi cosa deve fare l'automazione"));
    }
    let db = &state.db;
    let scope = shared::scope(db, &user).await?;
    let account = match req.account_id {
        Some(id) => {
            let ctx = shared::agent_account(db, &user, &scope, id).await?;
            Some((ctx.account.clone(), ctx.permissions.clone()))
        }
        None => shared::default_account(db, &scope).await?.map(|a| (a.account, a.permissions)),
    };
    let categories = match &account {
        Some((a, perms)) => shared::portfolio_snapshot(db, a, perms)
            .await?
            .categories
            .into_iter()
            .map(|c| CategoryRef { key: c.key, label: c.label, role: c.role, target_pct: c.target_pct })
            .collect(),
        None => vec![],
    };
    let parse_req = ParseRequest {
        account_id: account.as_ref().map(|(a, _)| a.id),
        instruments: candidate_instruments(db, &scope, &text).await?,
        categories,
        people: shared::people(db, &scope, account.as_ref().map(|(a, _)| a.id))
            .await?
            .into_iter()
            .map(|(_, p)| p)
            .collect(),
        text,
    };
    let settings = shared::load_settings(db, scope.household_id()).await?;
    let engine = shared::engine_for(&state, &scope).await?;
    shared::ensure_budget(db, &settings, engine.estimate_parse_cost(&parse_req)).await?;
    let outcome = match engine.parse_automation(&parse_req).await {
        Ok(o) => o,
        Err(e) => {
            // The model is unavailable: the keyword rules still understand the common sentences.
            tracing::warn!(error = ?e, "automation parsing engine failed");
            ParseOutcome { draft: parse::mock_parse(&parse_req), cost_eur: rust_decimal::Decimal::ZERO, calls: 0 }
        }
    };
    if outcome.calls > 0 || !outcome.cost_eur.is_zero() {
        shared::bump_usage(db, scope.household_id(), outcome.cost_eur, outcome.calls).await?;
    }
    let Some(draft) = outcome.draft else {
        return Err(validation(
            "text",
            "Non ho capito la regola: indica quando (un orario, un prezzo, un peso, una notizia) e cosa fare",
        ));
    };
    let rule = rules::parse_rule(&draft.trigger, &draft.action, Some(&draft.notify), draft.account_id.is_some())?;
    check_instruments(db, &rule).await?;
    Ok(Json(DraftDto {
        name: draft.name,
        account_id: draft.account_id,
        prompt: parse_req.text,
        trigger: rule.trigger_json(),
        action: rule.action_json(),
        notify: rule.notify_json(),
        summary: rule.describe(),
        cost_eur: outcome.cost_eur,
    }))
}

/// Instruments the sentence may name: those held in the caller's agent accounts, then catalog matches.
async fn candidate_instruments(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    text: &str,
) -> ApiResult<Vec<InstrumentRef>> {
    let held: Vec<Uuid> =
        shared::held_instruments(db, scope.account_ids()).await?.into_iter().filter_map(|h| h.instrument_id).collect();
    let mut out: Vec<InstrumentRef> = if held.is_empty() {
        vec![]
    } else {
        instruments::Entity::find()
            .filter(instruments::Column::Id.is_in(held))
            .order_by_asc(instruments::Column::Name)
            .all(db)
            .await?
            .into_iter()
            .map(|i| InstrumentRef { id: i.id, name: i.name, ticker: i.ticker })
            .collect()
    };
    let words: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3)
        .map(|w| w.to_lowercase())
        .take(20)
        .collect();
    if !words.is_empty() {
        let mut any = sea_orm::sea_query::Condition::any();
        for w in &words {
            any = any.add(sea_orm::sea_query::Expr::cust_with_values("lower(name) = $1", [w.clone()]));
            any = any.add(sea_orm::sea_query::Expr::cust_with_values("lower(ticker) = $1", [w.clone()]));
        }
        let catalog = instruments::Entity::find()
            .filter(any)
            .order_by_asc(instruments::Column::CreatedAt)
            .limit(10)
            .all(db)
            .await?;
        for i in catalog {
            if !out.iter().any(|o| o.id == i.id || o.name.eq_ignore_ascii_case(&i.name)) {
                out.push(InstrumentRef { id: i.id, name: i.name, ticker: i.ticker });
            }
        }
    }
    Ok(out)
}

// ---------- helpers ----------

async fn find(db: &impl ConnectionTrait, scope: &AgentScope, id: Uuid) -> ApiResult<automations::Model> {
    automations::Entity::find_by_id(id)
        .filter(automations::Column::HouseholdId.eq(scope.household_id()))
        .one(db)
        .await?
        .filter(|a| scope.sees(a.account_id))
        .ok_or(ApiError::NotFound("automation"))
}

/// The owner or a household admin may change an automation; other members only see it.
fn require_manager(scope: &AgentScope, a: &automations::Model) -> ApiResult<()> {
    if a.owner_person_id == scope.person_id() || scope.hh.is_admin() {
        Ok(())
    } else {
        Err(ApiError::forbidden("automation.owner"))
    }
}

async fn check_instruments(db: &impl ConnectionTrait, rule: &Rule) -> ApiResult<()> {
    let ids: std::collections::HashSet<Uuid> = rule.instrument_ids().into_iter().collect();
    if ids.is_empty() {
        return Ok(());
    }
    let found =
        instruments::Entity::find().filter(instruments::Column::Id.is_in(ids.iter().copied())).count(db).await?;
    if found as usize != ids.len() {
        return Err(validation("trigger", "Strumento non trovato nel catalogo"));
    }
    Ok(())
}

async fn record_change(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    action: &str,
    before: &AutomationDto,
    after: Option<&AutomationDto>,
) -> ApiResult<()> {
    crate::audit::Event {
        household_id: scope.household_id(),
        account_id: before.account_id,
        actor: crate::audit::Actor::Person(scope.person_id()),
        action,
        subject_id: Some(before.id),
        before: serde_json::to_value(before).ok(),
        after: after.and_then(|a| serde_json::to_value(a).ok()),
    }
    .record(db)
    .await
}
