//! `/agent/runs`: the agent's runs (7.4) and the executor shared with manual automation runs.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, Datelike, FixedOffset, Utc};
use chrono_tz::Tz;
use entity::{
    accounts, agent_run_sources, agent_run_steps, agent_runs, automations, instruments, notifications, predictions,
    quotes, reports, suggestions, wakes,
};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseConnection, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, OpenApi, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    engine::{AutomationRun, RunOutcome, RunRequest, WatchedQuote},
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
    Router::new().route("/agent/runs", get(list).post(create)).route("/agent/runs/{id}", get(detail))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(paths(list, create, detail), components(schemas(RunSummary, StepDto, SourceDto, RunDetail, CreateRun)))]
    struct Doc;
    Doc::openapi()
}

// ---------- DTOs ----------

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentRun)]
pub struct RunSummary {
    pub id: Uuid,
    pub wake_id: Option<Uuid>,
    /// The person the agent worked for (`null`: household-wide).
    pub on_behalf_of: Option<Uuid>,
    /// The account the run looked at: everyone with `agent.use` on it sees the run.
    pub account_id: Option<Uuid>,
    pub automation_id: Option<Uuid>,
    #[schema(example = "Sveglia manuale")]
    pub trigger_label: String,
    /// `running`, `succeeded`, `failed` or `cancelled`.
    #[schema(example = "succeeded")]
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
            account_id: r.account_id,
            automation_id: r.automation_id,
            trigger_label: r.trigger_label,
            status: r.status,
            started_at: r.started_at,
            finished_at: r.finished_at,
            cost_eur: r.cost_eur,
            conclusion: r.conclusion,
        }
    }
}

/// One step of the run's reasoning, as 7.4 lists them.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentRunStep)]
pub struct StepDto {
    pub position: i32,
    pub title: String,
    pub detail: Option<String>,
    pub duration_ms: i32,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentRunSource)]
pub struct SourceDto {
    pub title: String,
    pub url: Option<String>,
    pub publisher: Option<String>,
}

/// A run with its steps, sources and what it produced.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentRunDetail)]
pub struct RunDetail {
    #[serde(flatten)]
    pub run: RunSummary,
    /// Milliseconds the run took: `finishedAt − startedAt`, but never less than the sum of its steps' `durationMs`.
    /// `null` while running.
    pub duration_ms: Option<i64>,
    /// The model that ran it (`mock` or the provider's model id); for runs recorded before the model was stored, the
    /// engine the caller's agent uses now.
    pub model: String,
    pub steps: Vec<StepDto>,
    pub sources: Vec<SourceDto>,
    pub report_ids: Vec<Uuid>,
    pub suggestion_ids: Vec<Uuid>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// 1–100 (default 20).
    #[param(minimum = 1, maximum = 100)]
    pub limit: Option<u64>,
    /// Only runs started before this instant (RFC 3339 or `YYYY-MM-DD`), for paging.
    pub before: Option<String>,
}

/// "Sveglia ora". Without `accountId` the agent looks at the active account.
#[derive(Debug, Default, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreateAgentRun)]
pub struct CreateRun {
    pub account_id: Option<Uuid>,
    /// Defaults to `Sveglia manuale`.
    #[validate(length(min = 1, max = 120, message = "L'etichetta deve avere da 1 a 120 caratteri"))]
    #[schema(min_length = 1, max_length = 120)]
    pub label: Option<String>,
}

// ---------- handlers ----------

/// The runs the caller sees, newest first.
#[utoipa::path(
    get,
    path = "/agent/runs",
    operation_id = "listAgentRuns",
    tag = "agent",
    security(("bearer" = [])),
    params(ListQuery),
    responses(
        (status = 200, description = "Esecuzioni, dalla più recente", body = [RunSummary]),
        (status = 400, description = "Data `before` non valida", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<RunSummary>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let limit = q.limit.unwrap_or(20).clamp(1, 100);
    let mut query = agent_runs::Entity::find()
        .filter(agent_runs::Column::HouseholdId.eq(scope.household_id()))
        .filter(scope.visible_runs());
    if let Some(before) = &q.before {
        query = query.filter(agent_runs::Column::StartedAt.lt(shared::parse_instant("before", before)?));
    }
    let runs = query.order_by_desc(agent_runs::Column::StartedAt).limit(limit).all(&state.db).await?;
    Ok(Json(runs.into_iter().map(Into::into).collect()))
}

#[utoipa::path(
    get,
    path = "/agent/runs/{id}",
    operation_id = "getAgentRun",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Esecuzione")),
    responses(
        (status = 200, description = "Esecuzione con passi e fonti", body = RunDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Esecuzione non trovata", body = crate::openapi::ErrorResponse),
    )
)]
async fn detail(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<RunDetail>> {
    let scope = shared::scope(&state.db, &user).await?;
    let run = agent_runs::Entity::find_by_id(id)
        .filter(agent_runs::Column::HouseholdId.eq(scope.household_id()))
        .filter(scope.visible_runs())
        .one(&state.db)
        .await?
        .ok_or(ApiError::NotFound("run"))?;
    let model = match &run.model {
        Some(model) => model.clone(),
        None => shared::engine_for(&state, &scope).await?.model_label(),
    };
    Ok(Json(load_detail(&state.db, run, model).await?))
}

/// "Sveglia ora": run the engine synchronously on the named (or default) account; the body is optional.
#[utoipa::path(
    post,
    path = "/agent/runs",
    operation_id = "createAgentRun",
    tag = "agent",
    security(("bearer" = [])),
    request_body = Option<CreateRun>,
    responses(
        (status = 201, description = "Esecuzione completata", body = RunDetail),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `agent.use` mancante sul conto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Agente in pausa o budget AI del mese esaurito", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Etichetta non valida", body = crate::openapi::ErrorResponse),
    )
)]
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
        None => shared::default_account(&state.db, &scope).await?.map(|a| (a.account, a.permissions)),
    };
    let label = req.label.unwrap_or_else(|| "Sveglia manuale".into());
    let detail = execute(&state, &scope, RunSpec { trigger_label: label, account, automation: None }, None).await?;
    Ok((StatusCode::CREATED, Json(detail)))
}

// ---------- executor ----------

/// 409 of [`execute`] when another worker already completed the scheduled wake; the scheduler matches it.
pub const WAKE_NOT_RUNNING: &str = "La sveglia non è più in esecuzione";

pub struct RunSpec<'a> {
    pub trigger_label: String,
    pub account: Option<(accounts::Model, Vec<Permission>)>,
    pub automation: Option<(&'a automations::Model, Rule)>,
}

/// Guardrails, engine, then one transaction that records the run with its wake, steps, sources, outputs and cost.
///
/// `wake` is the scheduled wake being run (claimed as `running` by the scheduler); without one a `manual` wake
/// is recorded. An engine failure (timeout, upstream error) becomes a `failed` run, never an error response.
pub async fn execute(
    state: &AppState,
    scope: &AgentScope,
    spec: RunSpec<'_>,
    wake: Option<wakes::Model>,
) -> ApiResult<RunDetail> {
    let db = &state.db;
    let settings = shared::load_settings(db, scope.household_id()).await?;
    shared::ensure_not_paused(&settings)?;
    let engine = shared::engine_for(state, scope).await?;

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
    let request = RunRequest { trigger_label: spec.trigger_label.clone(), automation, ctx };
    shared::ensure_budget(db, &settings, engine.estimate_run_cost(&request)).await?;
    let started = Utc::now();
    let outcome = engine.run(&request).await;
    let model = engine.model_id();
    let account_id = spec.account.as_ref().map(|(a, _)| a.id);
    let automation_model = spec.automation.as_ref().map(|(m, _)| *m);

    let txn = db.begin().await?;
    let wake_id = match wake {
        Some(w) => {
            // Only the scheduler that claimed the wake completes it.
            let done = wakes::Entity::update_many()
                .col_expr(wakes::Column::Status, sea_orm::sea_query::Expr::value("done"))
                .filter(wakes::Column::Id.eq(w.id))
                .filter(wakes::Column::Status.eq("running"))
                .exec(&txn)
                .await?;
            if done.rows_affected != 1 {
                return Err(ApiError::Conflict(WAKE_NOT_RUNNING.into()));
            }
            w.id
        }
        None => {
            wakes::ActiveModel {
                id: Set(Uuid::now_v7()),
                household_id: Set(scope.household_id()),
                automation_id: Set(automation_model.map(|a| a.id)),
                kind: Set("manual".into()),
                label: Set(spec.trigger_label.clone()),
                scheduled_at: Set(started.into()),
                status: Set("done".into()),
                created_at: Set(started.into()),
                skip_reason: Set(None),
            }
            .insert(&txn)
            .await?
            .id
        }
    };
    let ids = RunIds { wake_id, account_id, automation: automation_model, model: model.clone(), tz: request.ctx.tz };
    let run = match outcome {
        Ok(outcome) => record_outcome(&txn, scope, &spec.trigger_label, ids, started, outcome).await?,
        Err(e) => {
            tracing::warn!(error = ?e, "agent engine failed");
            agent_runs::ActiveModel {
                id: Set(Uuid::now_v7()),
                household_id: Set(scope.household_id()),
                wake_id: Set(Some(wake_id)),
                on_behalf_of: Set(Some(scope.person_id())),
                trigger_label: Set(spec.trigger_label.clone()),
                status: Set("failed".into()),
                started_at: Set(started.into()),
                finished_at: Set(Some(Utc::now().into())),
                cost_eur: Set(Decimal::ZERO),
                conclusion: Set(Some(
                    "Il giro non è riuscito: il modello non ha risposto. Riprova più tardi, i tuoi dati non sono \
                     cambiati."
                        .into(),
                )),
                account_id: Set(account_id),
                automation_id: Set(automation_model.map(|a| a.id)),
                model: Set(Some(model.clone())),
            }
            .insert(&txn)
            .await?
        }
    };
    txn.commit().await?;
    load_detail(db, run, model).await
}

/// Where a run belongs, and the model that ran it.
struct RunIds<'a> {
    wake_id: Uuid,
    account_id: Option<Uuid>,
    automation: Option<&'a automations::Model>,
    model: String,
    /// The household's time zone, for the report's `meta` line.
    tz: Tz,
}

async fn watched_quote(db: &DatabaseConnection, trigger: &TriggerSpec) -> ApiResult<Option<WatchedQuote>> {
    let TriggerSpec::Price { instrument_id, .. } = trigger else {
        return Ok(None);
    };
    let Some(instrument) = instruments::Entity::find_by_id(*instrument_id).one(db).await? else {
        return Ok(None);
    };
    let quote = quotes::Entity::find_by_id(*instrument_id).one(db).await?;
    Ok(Some(WatchedQuote {
        name: instrument.name,
        price: quote.as_ref().map(|q| q.price),
        change_pct_day: quote.map(|q| q.change_pct_day),
    }))
}

async fn record_outcome(
    txn: &impl ConnectionTrait,
    scope: &AgentScope,
    trigger_label: &str,
    ids: RunIds<'_>,
    started: DateTime<Utc>,
    outcome: RunOutcome,
) -> ApiResult<agent_runs::Model> {
    let hid = scope.household_id();
    let RunIds { wake_id, account_id, automation, model, tz } = ids;
    let finished = Utc::now();
    let run = agent_runs::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(hid),
        wake_id: Set(Some(wake_id)),
        on_behalf_of: Set(Some(scope.person_id())),
        trigger_label: Set(trigger_label.into()),
        status: Set("succeeded".into()),
        started_at: Set(started.into()),
        finished_at: Set(Some(finished.into())),
        cost_eur: Set(outcome.cost_eur),
        conclusion: Set(Some(outcome.conclusion.clone())),
        account_id: Set(account_id),
        automation_id: Set(automation.map(|a| a.id)),
        model: Set(Some(model)),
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
        let mut body = r.body.clone();
        if body.get("meta").is_none_or(|m| m.as_str().is_none_or(|s| s.trim().is_empty())) {
            let wall_ms = (finished - started).num_milliseconds();
            let took = run_duration_ms(Some(wall_ms), outcome.steps.iter().map(|s| s.duration_ms)).unwrap_or(wall_ms);
            body["meta"] = serde_json::json!(report_meta(tz, started, took));
        }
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
            body: Set(body),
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

    let mut stored_suggestions = 0;
    for s in &outcome.suggestions {
        // One open proposal of a kind per account; snoozed kinds are not proposed again.
        if shared::upsert_suggestion(txn, hid, account_id, Some(run.id), s).await?.is_some() {
            stored_suggestions += 1;
        }
    }

    if let Some(n) = &outcome.notification {
        notifications::ActiveModel {
            id: Set(Uuid::now_v7()),
            person_id: Set(scope.person_id()),
            title: Set(n.title.clone()),
            body: Set(n.body.clone()),
            link: Set(n.link.clone().or_else(|| Some(format!("/agent/runs/{}", run.id)))),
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
            "suggestions": stored_suggestions,
        })),
    }
    .record(txn)
    .await?;
    Ok(run)
}

pub async fn load_detail(db: &impl ConnectionTrait, run: agent_runs::Model, model: String) -> ApiResult<RunDetail> {
    let steps: Vec<StepDto> = agent_run_steps::Entity::find()
        .filter(agent_run_steps::Column::RunId.eq(run.id))
        .order_by_asc(agent_run_steps::Column::Position)
        .all(db)
        .await?
        .into_iter()
        .map(|s| StepDto { position: s.position, title: s.title, detail: s.detail, duration_ms: s.duration_ms })
        .collect();
    let sources = agent_run_sources::Entity::find()
        .filter(agent_run_sources::Column::RunId.eq(run.id))
        .all(db)
        .await?
        .into_iter()
        .map(|s| SourceDto { title: s.title, url: s.url, publisher: s.publisher })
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
    let wall_clock_ms = run.finished_at.map(|f| (f - run.started_at).num_milliseconds());
    let duration_ms = run_duration_ms(wall_clock_ms, steps.iter().map(|s| s.duration_ms));
    Ok(RunDetail { run: run.into(), duration_ms, model, steps, sources, report_ids, suggestion_ids })
}

/// How long a finished run took: its steps are its timeline, so the run lasts at least as long as they add up to.
/// The deterministic engine declares the steps' durations without waiting for them, which made `finished_at −
/// started_at` a millisecond while the steps showed seconds; a model call is timed and its steps share the elapsed
/// time, so there both agree. `None` while the run has not finished.
fn run_duration_ms(wall_clock_ms: Option<i64>, step_ms: impl IntoIterator<Item = i32>) -> Option<i64> {
    let steps_ms: i64 = step_ms.into_iter().map(|ms| i64::from(ms.max(0))).sum();
    wall_clock_ms.map(|wall| wall.max(0).max(steps_ms))
}

/// The line above a report's title: "Scritto dall'agente · dom 6 dic, 07:00 · 41 s", with the run's start in the
/// household's time zone and its duration as the run detail shows it.
fn report_meta(tz: Tz, started: DateTime<Utc>, duration_ms: i64) -> String {
    const DAYS: [&str; 7] = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"];
    const MONTHS: [&str; 12] = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
    let at = started.with_timezone(&tz);
    let secs = ((duration_ms.max(0) + 500) / 1000).max(1);
    let took = if secs < 60 { format!("{secs} s") } else { format!("{} min {} s", secs / 60, secs % 60) };
    format!(
        "Scritto dall'agente · {} {} {}, {} · {took}",
        DAYS[at.weekday().num_days_from_monday() as usize],
        at.day(),
        MONTHS[at.month0() as usize],
        at.format("%H:%M")
    )
}

#[cfg(test)]
mod tests {
    use super::{report_meta, run_duration_ms};
    use chrono::{TimeZone, Utc};

    #[test]
    fn duration_covers_the_steps() {
        // The mock engine finishes in a millisecond but declares 6,5 s of steps.
        assert_eq!(run_duration_ms(Some(1), [330, 780, 5_390]), Some(6_500));
        // A slower run keeps its wall-clock time.
        assert_eq!(run_duration_ms(Some(41_000), [800, 300]), Some(41_000));
        assert_eq!(run_duration_ms(Some(5), []), Some(5));
        assert_eq!(run_duration_ms(None, [100]), None);
    }

    #[test]
    fn report_meta_reads_like_the_seed() {
        let started = Utc.with_ymd_and_hms(2026, 12, 6, 6, 0, 0).unwrap();
        assert_eq!(
            report_meta(chrono_tz::Europe::Rome, started, 40_600),
            "Scritto dall'agente · dom 6 dic, 07:00 · 41 s"
        );
        assert_eq!(
            report_meta(chrono_tz::Europe::Rome, started, 75_000),
            "Scritto dall'agente · dom 6 dic, 07:00 · 1 min 15 s"
        );
    }
}
