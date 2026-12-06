//! `/agent/automations`: rules the agent follows (7.1 list and switches, 7.11 creation, "Prova ora").

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{automations, instruments};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, PaginatorTrait,
    QueryFilter, QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;
use validator::Validate;

use super::{
    rules::{self, Rule},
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
        .route(
            "/agent/automations/{id}",
            get(detail).patch(update).delete(remove),
        )
        .route("/agent/automations/{id}/toggle", post(toggle))
        .route("/agent/automations/{id}/run", post(run_now))
}

// ---------- DTOs ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationDto {
    pub id: Uuid,
    pub account_id: Option<Uuid>,
    pub owner_person_id: Uuid,
    pub name: String,
    pub prompt: String,
    pub trigger: Value,
    pub action: Value,
    pub notify: Value,
    /// Italian labels of the QUANDO / FA / AVVISA blocks.
    pub summary: Value,
    pub enabled: bool,
    pub last_run_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
}

fn to_dto(a: automations::Model) -> AutomationDto {
    let summary = rules::parse_rule(
        &a.trigger,
        &a.action,
        Some(&a.notify),
        a.account_id.is_some(),
    )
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

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateAutomation {
    pub account_id: Option<Uuid>,
    #[validate(length(min = 1, max = 80))]
    pub name: String,
    #[validate(length(max = 2000))]
    #[serde(default)]
    pub prompt: String,
    pub trigger: Value,
    pub action: Value,
    pub notify: Option<Value>,
    pub enabled: Option<bool>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateAutomation {
    #[validate(length(min = 1, max = 80))]
    pub name: Option<String>,
    #[validate(length(max = 2000))]
    pub prompt: Option<String>,
    pub trigger: Option<Value>,
    pub action: Option<Value>,
    pub notify: Option<Value>,
    pub enabled: Option<bool>,
}

// ---------- handlers ----------

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<AutomationDto>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let rows = automations::Entity::find()
        .filter(automations::Column::HouseholdId.eq(scope.household_id()))
        .filter(scope.visible_condition(automations::Column::AccountId))
        .order_by_asc(automations::Column::CreatedAt)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(to_dto).collect()))
}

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
    let rule = rules::parse_rule(
        &req.trigger,
        &req.action,
        req.notify.as_ref(),
        req.account_id.is_some(),
    )?;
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

async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<AutomationDto>> {
    let scope = shared::scope(&state.db, &user).await?;
    Ok(Json(to_dto(find(&state.db, &scope, id).await?)))
}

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
    record_change(
        &txn,
        &scope,
        "agent.automation_updated",
        &before,
        Some(&dto),
    )
    .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let scope = shared::scope(&state.db, &user).await?;
    let current = find(&state.db, &scope, id).await?;
    require_manager(&scope, &current)?;
    let before = to_dto(current.clone());
    let txn = state.db.begin().await?;
    automations::Entity::delete_by_id(current.id)
        .exec(&txn)
        .await?;
    record_change(&txn, &scope, "agent.automation_deleted", &before, None).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn toggle(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<AutomationDto>> {
    let scope = shared::scope(&state.db, &user).await?;
    let current = find(&state.db, &scope, id).await?;
    require_manager(&scope, &current)?;
    let before = to_dto(current.clone());
    let enabled = !current.enabled;
    let mut am = current.into_active_model();
    am.enabled = Set(enabled);
    let txn = state.db.begin().await?;
    let dto = to_dto(am.update(&txn).await?);
    record_change(
        &txn,
        &scope,
        "agent.automation_toggled",
        &before,
        Some(&dto),
    )
    .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// "Prova ora": run the automation once through the engine, with the caller's permissions.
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
        None => shared::default_account(&state.db, &scope)
            .await?
            .map(|a| (a.account, a.permissions)),
    };
    let spec = RunSpec {
        trigger_label: format!("Automazione «{}»", automation.name),
        account,
        automation: Some((&automation, rule)),
    };
    let detail = runs::execute(&state.db, &scope, spec).await?;
    Ok((StatusCode::CREATED, Json(detail)))
}

// ---------- helpers ----------

async fn find(
    db: &impl ConnectionTrait,
    scope: &AgentScope,
    id: Uuid,
) -> ApiResult<automations::Model> {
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
    let found = instruments::Entity::find()
        .filter(instruments::Column::Id.is_in(ids.iter().copied()))
        .count(db)
        .await?;
    if found as usize != ids.len() {
        return Err(validation("trigger", "unknown instrument"));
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
