//! `/agent/runs`: the agent's runs (7.4) and the executor shared with manual automation runs.

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{
    accounts, agent_run_sources, agent_run_steps, agent_runs, automations, instruments,
    notifications, predictions, quotes, reports, suggestions, wakes,
};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseConnection, EntityTrait,
    IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set, TransactionTrait,
    sea_query::Condition,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{
    engine::{AutomationRun, RunOutcome, RunRequest, WatchedQuote, engine},
    rules::{Rule, TriggerSpec},
    shared::{self, AgentScope},
};
use crate::{
    audit::{self, Actor},
    auth::AuthUser,
    authz::Permission,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/runs", get(list).post(create))
        .route("/agent/runs/{id}", get(detail))
}

// ---------- DTOs ----------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunSummary {
    pub id: Uuid,
    pub wake_id: Option<Uuid>,
    pub on_behalf_of: Option<Uuid>,
    pub trigger_label: String,
    pub status: String,
    pub started_at: DateTime<FixedOffset>,
    pub finished_at: Option<DateTime<FixedOffset>>,
    pub cost_eur: Decimal,
    pub conclusion: Option<String>,
}

impl From<agent_runs::Model> for RunSummary {
    fn from(r: agent_runs::Model) -> Self {
        Self {
            id: r.id,
            wake_id: r.wake_id,
            on_behalf_of: r.on_behalf_of,
            trigger_label: r.trigger_label,
            status: r.status,
            started_at: r.started_at,
            finished_at: r.finished_at,
            cost_eur: r.cost_eur,
            conclusion: r.conclusion,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepDto {
    pub position: i32,
    pub title: String,
    pub detail: Option<String>,
    pub duration_ms: i32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceDto {
    pub title: String,
    pub url: Option<String>,
    pub publisher: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunDetail {
    #[serde(flatten)]
    pub run: RunSummary,
    pub duration_ms: Option<i64>,
    pub model: &'static str,
    pub steps: Vec<StepDto>,
    pub sources: Vec<SourceDto>,
    pub report_ids: Vec<Uuid>,
    pub suggestion_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListQuery {
    pub limit: Option<u64>,
    /// Only runs started before this instant (RFC 3339), for paging.
    pub before: Option<String>,
}

#[derive(Debug, Default, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateRun {
    pub account_id: Option<Uuid>,
    #[validate(length(min = 1, max = 120))]
    pub label: Option<String>,
}

// ---------- handlers ----------

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<RunSummary>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let limit = q.limit.unwrap_or(20).clamp(1, 100);
    let mut query = agent_runs::Entity::find()
        .filter(agent_runs::Column::HouseholdId.eq(scope.household_id()))
        .filter(visible(&scope));
    if let Some(before) = &q.before {
        query = query
            .filter(agent_runs::Column::StartedAt.lt(shared::parse_instant("before", before)?));
    }
    let runs = query
        .order_by_desc(agent_runs::Column::StartedAt)
        .limit(limit)
        .all(&state.db)
        .await?;
    Ok(Json(runs.into_iter().map(Into::into).collect()))
}

async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<RunDetail>> {
    let scope = shared::scope(&state.db, &user).await?;
    let run = agent_runs::Entity::find_by_id(id)
        .filter(agent_runs::Column::HouseholdId.eq(scope.household_id()))
        .filter(visible(&scope))
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("run"))?;
    Ok(Json(load_detail(&state.db, run).await?))
}

/// "Sveglia ora": run the engine synchronously on the named (or default) account.
async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    body: Option<Json<CreateRun>>,
) -> ApiResult<(StatusCode, Json<RunDetail>)> {
    let req = body.map(|Json(r)| r).unwrap_or_default();
    req.validate()?;
    let scope = shared::scope(&state.db, &user).await?;
    let account = match req.account_id {
        Some(id) => {
            let ctx = shared::agent_account(&state.db, &user, &scope, id).await?;
            Some((ctx.account.clone(), ctx.permissions.clone()))
        }
        None => shared::default_account(&state.db, &scope)
            .await?
            .map(|a| (a.account, a.permissions)),
    };
    let label = req.label.unwrap_or_else(|| "Sveglia manuale".into());
    let detail = execute(
        &state.db,
        &scope,
        RunSpec {
            trigger_label: label,
            account,
            automation: None,
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(detail)))
}

/// Runs are personal: the caller sees the runs done on their behalf and the household-wide ones.
fn visible(scope: &AgentScope) -> Condition {
    Condition::any()
        .add(agent_runs::Column::OnBehalfOf.is_null())
        .add(agent_runs::Column::OnBehalfOf.eq(scope.person_id()))
}

// ---------- executor ----------

pub struct RunSpec<'a> {
    pub trigger_label: String,
    pub account: Option<(accounts::Model, Vec<Permission>)>,
    pub automation: Option<(&'a automations::Model, Rule)>,
}

/// Guardrails, engine, then one transaction that records the run with its wake, steps, sources, outputs and cost.
pub async fn execute(
    db: &DatabaseConnection,
    scope: &AgentScope,
    spec: RunSpec<'_>,
) -> ApiResult<RunDetail> {
    let settings = shared::load_settings(db, scope.household_id()).await?;
    shared::ensure_not_paused(&settings)?;
    shared::ensure_budget(db, &settings, engine().estimate_run_cost()).await?;

    let account_ref = spec.account.as_ref().map(|(a, p)| (a, p.as_slice()));
    let ctx = shared::engine_context(db, scope, &settings, account_ref).await?;
    let automation = match &spec.automation {
        Some((model, rule)) => Some(AutomationRun {
            name: model.name.clone(),
            prompt: model.prompt.clone(),
            trigger: rule.trigger.clone(),
            action: rule.action.clone(),
            notify: rule.notify.clone(),
            watched: watched_quote(db, &rule.trigger).await?,
        }),
        None => None,
    };
    let request = RunRequest {
        trigger_label: spec.trigger_label.clone(),
        automation,
        ctx,
    };
    let started = Utc::now();
    let outcome = engine().run(&request).await;
    let account_id = spec.account.as_ref().map(|(a, _)| a.id);
    let automation_model = spec.automation.as_ref().map(|(m, _)| *m);

    let txn = db.begin().await?;
    let wake = wakes::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(scope.household_id()),
        automation_id: Set(automation_model.map(|a| a.id)),
        kind: Set("manual".into()),
        label: Set(spec.trigger_label.clone()),
        scheduled_at: Set(started.into()),
        status: Set("done".into()),
        created_at: Set(started.into()),
    }
    .insert(&txn)
    .await?;
    let run = match outcome {
        Ok(outcome) => {
            record_outcome(
                &txn,
                scope,
                &spec.trigger_label,
                wake.id,
                account_id,
                automation_model,
                started,
                outcome,
            )
            .await?
        }
        Err(e) => {
            tracing::warn!(error = ?e, "agent engine failed");
            agent_runs::ActiveModel {
                id: Set(Uuid::now_v7()),
                household_id: Set(scope.household_id()),
                wake_id: Set(Some(wake.id)),
                on_behalf_of: Set(Some(scope.person_id())),
                trigger_label: Set(spec.trigger_label.clone()),
                status: Set("failed".into()),
                started_at: Set(started.into()),
                finished_at: Set(Some(Utc::now().into())),
                cost_eur: Set(Decimal::ZERO),
                conclusion: Set(Some("Il giro non è riuscito: riprova più tardi.".into())),
            }
            .insert(&txn)
            .await?
        }
    };
    txn.commit().await?;
    load_detail(db, run).await
}

async fn watched_quote(
    db: &DatabaseConnection,
    trigger: &TriggerSpec,
) -> ApiResult<Option<WatchedQuote>> {
    let TriggerSpec::Price { instrument_id, .. } = trigger else {
        return Ok(None);
    };
    let Some(instrument) = instruments::Entity::find_by_id(*instrument_id)
        .one(db)
        .await?
    else {
        return Ok(None);
    };
    let quote = quotes::Entity::find_by_id(*instrument_id).one(db).await?;
    Ok(Some(WatchedQuote {
        name: instrument.name,
        price: quote.as_ref().map(|q| q.price),
        change_pct_day: quote.map(|q| q.change_pct_day),
    }))
}

#[allow(clippy::too_many_arguments)]
async fn record_outcome(
    txn: &impl ConnectionTrait,
    scope: &AgentScope,
    trigger_label: &str,
    wake_id: Uuid,
    account_id: Option<Uuid>,
    automation: Option<&automations::Model>,
    started: DateTime<Utc>,
    outcome: RunOutcome,
) -> ApiResult<agent_runs::Model> {
    let hid = scope.household_id();
    let run = agent_runs::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(hid),
        wake_id: Set(Some(wake_id)),
        on_behalf_of: Set(Some(scope.person_id())),
        trigger_label: Set(trigger_label.into()),
        status: Set("succeeded".into()),
        started_at: Set(started.into()),
        finished_at: Set(Some(Utc::now().into())),
        cost_eur: Set(outcome.cost_eur),
        conclusion: Set(Some(outcome.conclusion.clone())),
    }
    .insert(txn)
    .await?;

    for (i, s) in outcome.steps.iter().enumerate() {
        agent_run_steps::ActiveModel {
            id: Set(Uuid::now_v7()),
            run_id: Set(run.id),
            position: Set(i as i32 + 1),
            title: Set(s.title.clone()),
            detail: Set(s.detail.clone()),
            duration_ms: Set(s.duration_ms.max(0)),
        }
        .insert(txn)
        .await?;
    }
    for s in &outcome.sources {
        agent_run_sources::ActiveModel {
            id: Set(Uuid::now_v7()),
            run_id: Set(run.id),
            title: Set(s.title.clone()),
            url: Set(s.url.clone()),
            publisher: Set(s.publisher.clone()),
        }
        .insert(txn)
        .await?;
    }

    if let Some(r) = &outcome.report {
        let last = reports::Entity::find()
            .filter(reports::Column::HouseholdId.eq(hid))
            .filter(reports::Column::Kind.eq(r.kind.as_str()))
            .order_by_desc(reports::Column::Number)
            .one(txn)
            .await?;
        let report = reports::ActiveModel {
            id: Set(Uuid::now_v7()),
            household_id: Set(hid),
            account_id: Set(account_id),
            run_id: Set(Some(run.id)),
            kind: Set(r.kind.clone()),
            number: Set(last.map_or(1, |l| l.number + 1)),
            period_start: Set(Some(r.period_start)),
            period_end: Set(Some(r.period_end)),
            title: Set(r.title.clone()),
            body: Set(r.body.clone()),
            read_at: Set(None),
            created_at: Set(Utc::now().into()),
        }
        .insert(txn)
        .await?;
        if let Some(p) = &outcome.prediction {
            predictions::ActiveModel {
                id: Set(Uuid::now_v7()),
                household_id: Set(hid),
                report_id: Set(Some(report.id)),
                statement: Set(p.statement.clone()),
                confidence: Set(p.confidence),
                check_by: Set(p.check_by),
                outcome: Set("pending".into()),
                checked_at: Set(None),
            }
            .insert(txn)
            .await?;
        }
    }

    for s in &outcome.suggestions {
        // One open proposal of a kind per account: refresh it instead of piling up duplicates.
        let existing = suggestions::Entity::find()
            .filter(suggestions::Column::HouseholdId.eq(hid))
            .filter(suggestions::Column::Kind.eq(s.kind.as_str()))
            .filter(suggestions::Column::Status.eq("open"))
            .filter(match account_id {
                Some(id) => suggestions::Column::AccountId.eq(id),
                None => suggestions::Column::AccountId.is_null(),
            })
            .one(txn)
            .await?;
        match existing {
            Some(e) => {
                let mut am = e.into_active_model();
                am.run_id = Set(Some(run.id));
                am.title = Set(s.title.clone());
                am.body = Set(s.body.clone());
                am.payload = Set(s.payload.clone());
                am.update(txn).await?;
            }
            None => {
                suggestions::ActiveModel {
                    id: Set(Uuid::now_v7()),
                    household_id: Set(hid),
                    account_id: Set(account_id),
                    run_id: Set(Some(run.id)),
                    kind: Set(s.kind.clone()),
                    title: Set(s.title.clone()),
                    body: Set(s.body.clone()),
                    payload: Set(s.payload.clone()),
                    status: Set("open".into()),
                    resolved_by: Set(None),
                    resolved_at: Set(None),
                    created_at: Set(Utc::now().into()),
                }
                .insert(txn)
                .await?;
            }
        }
    }

    if let Some(n) = &outcome.notification {
        notifications::ActiveModel {
            id: Set(Uuid::now_v7()),
            person_id: Set(scope.person_id()),
            title: Set(n.title.clone()),
            body: Set(n.body.clone()),
            link: Set(n
                .link
                .clone()
                .or_else(|| Some(format!("/agent/runs/{}", run.id)))),
            read_at: Set(None),
            created_at: Set(Utc::now().into()),
        }
        .insert(txn)
        .await?;
    }

    if let Some(a) = automation {
        let mut am = a.clone().into_active_model();
        am.last_run_at = Set(Some(Utc::now().into()));
        am.update(txn).await?;
    }

    shared::bump_usage(txn, hid, outcome.cost_eur, outcome.calls).await?;
    audit::Event {
        household_id: hid,
        account_id,
        actor: Actor::Agent,
        action: "agent.run_completed",
        subject_id: Some(run.id),
        before: None,
        after: Some(serde_json::json!({
            "triggerLabel": trigger_label,
            "onBehalfOf": scope.person_id(),
            "automationId": automation.map(|a| a.id),
            "costEur": outcome.cost_eur,
            "suggestions": outcome.suggestions.len(),
        })),
    }
    .record(txn)
    .await?;
    Ok(run)
}

pub async fn load_detail(
    db: &impl ConnectionTrait,
    run: agent_runs::Model,
) -> ApiResult<RunDetail> {
    let steps = agent_run_steps::Entity::find()
        .filter(agent_run_steps::Column::RunId.eq(run.id))
        .order_by_asc(agent_run_steps::Column::Position)
        .all(db)
        .await?
        .into_iter()
        .map(|s| StepDto {
            position: s.position,
            title: s.title,
            detail: s.detail,
            duration_ms: s.duration_ms,
        })
        .collect();
    let sources = agent_run_sources::Entity::find()
        .filter(agent_run_sources::Column::RunId.eq(run.id))
        .all(db)
        .await?
        .into_iter()
        .map(|s| SourceDto {
            title: s.title,
            url: s.url,
            publisher: s.publisher,
        })
        .collect();
    let report_ids = reports::Entity::find()
        .filter(reports::Column::RunId.eq(run.id))
        .all(db)
        .await?
        .into_iter()
        .map(|r| r.id)
        .collect();
    let suggestion_ids = suggestions::Entity::find()
        .filter(suggestions::Column::RunId.eq(run.id))
        .all(db)
        .await?
        .into_iter()
        .map(|s| s.id)
        .collect();
    let duration_ms = run
        .finished_at
        .map(|f| (f - run.started_at).num_milliseconds());
    Ok(RunDetail {
        run: run.into(),
        duration_ms,
        model: shared::engine_label(),
        steps,
        sources,
        report_ids,
        suggestion_ids,
    })
}
