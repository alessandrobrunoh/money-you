//! `/agent/threads` (7.2): chat with the agent. Threads are private to the person who opened them: anyone else,
//! household members included, gets 404.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::{chat_messages, chat_threads};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    engine::{ChatReply, ChatRequest},
    shared::{self, AgentScope},
};
use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/threads", get(list).post(create))
        .route("/agent/threads/{id}", axum::routing::delete(remove))
        .route("/agent/threads/{id}/messages", get(messages).post(send))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(
        paths(list, create, remove, messages, send),
        components(schemas(ThreadDto, MessageDto, ExchangeDto, CreateThread, SendMessage))
    )]
    struct Doc;
    Doc::openapi()
}

const DEFAULT_TITLE: &str = "Nuova conversazione";

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentThread)]
pub struct ThreadDto {
    pub id: Uuid,
    pub title: String,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
}

impl From<chat_threads::Model> for ThreadDto {
    fn from(t: chat_threads::Model) -> Self {
        Self { id: t.id, title: t.title, created_at: t.created_at, updated_at: t.updated_at }
    }
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentMessage)]
pub struct MessageDto {
    pub id: Uuid,
    /// `user` or `agent`.
    #[schema(example = "agent")]
    pub role: String,
    pub content: String,
    /// Rich answer for agent messages: `{ kind: text | allocation | impact, ... }`.
    #[schema(value_type = Option<Object>)]
    pub rich: Option<Value>,
    pub created_at: DateTime<FixedOffset>,
}

impl From<chat_messages::Model> for MessageDto {
    fn from(m: chat_messages::Model) -> Self {
        Self { id: m.id, role: m.role, content: m.content, rich: m.rich, created_at: m.created_at }
    }
}

/// The question, the answer and the thread after both.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentExchange)]
pub struct ExchangeDto {
    pub thread: ThreadDto,
    pub message: MessageDto,
    pub reply: MessageDto,
    pub cost_eur: Decimal,
    /// A proposal the answer created (or refreshed), to approve in `/agent/suggestions`.
    pub suggestion_id: Option<Uuid>,
}

/// What the person reads when the model cannot answer (timeout, upstream error, refusal).
const UNAVAILABLE: &str = "In questo momento non riesco a ragionare sui tuoi dati: il servizio del modello non \
                           risponde. Riprova tra qualche minuto. Nel frattempo i numeri del portafoglio e del piano \
                           sono sempre aggiornati nelle loro pagine.";

#[derive(Debug, Default, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreateAgentThread)]
pub struct CreateThread {
    /// Defaults to `Nuova conversazione`, replaced by the start of the first message.
    #[validate(length(min = 1, max = 120, message = "Il titolo deve avere da 1 a 120 caratteri"))]
    #[schema(min_length = 1, max_length = 120)]
    pub title: Option<String>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = SendAgentMessage)]
pub struct SendMessage {
    #[validate(length(min = 1, max = 4000, message = "Il messaggio deve avere da 1 a 4000 caratteri"))]
    #[schema(min_length = 1, max_length = 4000, example = "Come sta andando il mio portafoglio?")]
    pub content: String,
    /// Account the question is about; defaults to the active account.
    pub account_id: Option<Uuid>,
}

/// The caller's conversations, most recently active first.
#[utoipa::path(
    get,
    path = "/agent/threads",
    operation_id = "listAgentThreads",
    tag = "agent",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Conversazioni", body = [ThreadDto]),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<ThreadDto>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let rows = chat_threads::Entity::find()
        .filter(chat_threads::Column::HouseholdId.eq(scope.household_id()))
        .filter(chat_threads::Column::PersonId.eq(scope.person_id()))
        .order_by_desc(chat_threads::Column::UpdatedAt)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Open a conversation; the body is optional.
#[utoipa::path(
    post,
    path = "/agent/threads",
    operation_id = "createAgentThread",
    tag = "agent",
    security(("bearer" = [])),
    request_body = Option<CreateThread>,
    responses(
        (status = 201, description = "Conversazione aperta", body = ThreadDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Titolo non valido", body = crate::openapi::ErrorResponse),
    )
)]
async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    body: Option<Json<CreateThread>>,
) -> ApiResult<(StatusCode, Json<ThreadDto>)> {
    let req = body.map(|Json(r)| r).unwrap_or_default();
    req.validate()?;
    let scope = shared::scope(&state.db, &user).await?;
    let now = Utc::now();
    let thread = chat_threads::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(scope.household_id()),
        person_id: Set(scope.person_id()),
        title: Set(req.title.map(|t| t.trim().to_owned()).unwrap_or_else(|| DEFAULT_TITLE.into())),
        created_at: Set(now.into()),
        updated_at: Set(now.into()),
    }
    .insert(&state.db)
    .await?;
    Ok((StatusCode::CREATED, Json(thread.into())))
}

async fn find(db: &impl ConnectionTrait, scope: &AgentScope, id: Uuid) -> ApiResult<chat_threads::Model> {
    chat_threads::Entity::find_by_id(id)
        .filter(chat_threads::Column::HouseholdId.eq(scope.household_id()))
        .filter(chat_threads::Column::PersonId.eq(scope.person_id()))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("thread"))
}

/// The conversation's messages, oldest first.
#[utoipa::path(
    get,
    path = "/agent/threads/{id}/messages",
    operation_id = "listAgentMessages",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Conversazione")),
    responses(
        (status = 200, description = "Messaggi, dal più vecchio", body = [MessageDto]),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conversazione non trovata (o di un'altra persona)", body = crate::openapi::ErrorResponse),
    )
)]
async fn messages(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Vec<MessageDto>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let thread = find(&state.db, &scope, id).await?;
    let rows = chat_messages::Entity::find()
        .filter(chat_messages::Column::ThreadId.eq(thread.id))
        .order_by_asc(chat_messages::Column::CreatedAt)
        .order_by_asc(chat_messages::Column::Id)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Store the question, ask the engine (with the caller's permissions), store the answer and bill the month. When
/// the model is unavailable the answer says so and nothing is billed.
#[utoipa::path(
    post,
    path = "/agent/threads/{id}/messages",
    operation_id = "sendAgentMessage",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Conversazione")),
    request_body = SendMessage,
    responses(
        (status = 201, description = "Domanda e risposta salvate", body = ExchangeDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso `agent.use` mancante sul conto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conversazione o conto non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Budget AI del mese esaurito", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Messaggio vuoto o troppo lungo", body = crate::openapi::ErrorResponse),
    )
)]
async fn send(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<SendMessage>,
) -> ApiResult<(StatusCode, Json<ExchangeDto>)> {
    req.validate()?;
    let content = req.content.trim().to_owned();
    if content.is_empty() {
        return Err(shared::validation("content", "Il messaggio non può essere vuoto"));
    }
    let db = &state.db;
    let scope = shared::scope(db, &user).await?;
    let thread = find(db, &scope, id).await?;
    let settings = shared::load_settings(db, scope.household_id()).await?;
    let engine = shared::engine_for(&state, &scope).await?;

    let account = match req.account_id {
        Some(account_id) => {
            let ctx = shared::agent_account(db, &user, &scope, account_id).await?;
            Some((ctx.account.clone(), ctx.permissions.clone()))
        }
        None => shared::default_account(db, &scope).await?.map(|a| (a.account, a.permissions)),
    };
    let ctx = shared::engine_context(db, &scope, &settings, account.as_ref().map(|(a, p)| (a, p.as_slice()))).await?;
    let mut history: Vec<(String, String)> = chat_messages::Entity::find()
        .filter(chat_messages::Column::ThreadId.eq(thread.id))
        .order_by_desc(chat_messages::Column::CreatedAt)
        .limit(20)
        .all(db)
        .await?
        .into_iter()
        .map(|m| (m.role, m.content))
        .collect();
    history.reverse();
    let request = ChatRequest { message: content.clone(), history, ctx };
    shared::ensure_budget(db, &settings, engine.estimate_chat_cost(&request)).await?;
    let reply = match engine.reply(&request).await {
        Ok(reply) => reply,
        Err(e) => {
            // An upstream failure is not the caller's fault: answer kindly, bill nothing.
            tracing::warn!(error = ?e, "agent chat engine failed");
            ChatReply { content: UNAVAILABLE.into(), rich: None, suggestion: None, cost_eur: Decimal::ZERO, calls: 0 }
        }
    };
    let account_id = request.ctx.portfolio.as_ref().map(|p| p.account_id);

    let txn = db.begin().await?;
    let asked_at = Utc::now();
    let message = chat_messages::ActiveModel {
        id: Set(Uuid::now_v7()),
        thread_id: Set(thread.id),
        role: Set("user".into()),
        content: Set(content.clone()),
        rich: Set(None),
        created_at: Set(asked_at.into()),
    }
    .insert(&txn)
    .await?;
    let answer = chat_messages::ActiveModel {
        id: Set(Uuid::now_v7()),
        thread_id: Set(thread.id),
        role: Set("agent".into()),
        content: Set(reply.content),
        rich: Set(reply.rich),
        created_at: Set((asked_at + chrono::Duration::milliseconds(1)).into()),
    }
    .insert(&txn)
    .await?;
    let first_message = thread.title == DEFAULT_TITLE;
    let mut am = thread.into_active_model();
    if first_message {
        am.title = Set(content.chars().take(60).collect());
    }
    am.updated_at = Set(Utc::now().into());
    let thread = am.update(&txn).await?;
    let suggestion_id = match &reply.suggestion {
        Some(s) => {
            let id = shared::upsert_suggestion(&txn, scope.household_id(), account_id, None, s).await?;
            if let Some(id) = id {
                shared::audit_household(&txn, &scope, account_id, "agent.suggestion_proposed", Some(id), None).await?;
            }
            id
        }
        None => None,
    };
    if reply.calls > 0 || !reply.cost_eur.is_zero() {
        shared::bump_usage(&txn, scope.household_id(), reply.cost_eur, reply.calls).await?;
    }
    txn.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(ExchangeDto {
            thread: thread.into(),
            message: message.into(),
            reply: answer.into(),
            cost_eur: reply.cost_eur,
            suggestion_id,
        }),
    ))
}

/// Delete a conversation with all its messages.
#[utoipa::path(
    delete,
    path = "/agent/threads/{id}",
    operation_id = "deleteAgentThread",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Conversazione")),
    responses(
        (status = 204, description = "Conversazione eliminata"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conversazione non trovata (o di un'altra persona)", body = crate::openapi::ErrorResponse),
    )
)]
async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let scope = shared::scope(&state.db, &user).await?;
    let thread = find(&state.db, &scope, id).await?;
    // Messages go with the thread (ON DELETE CASCADE): deleting a chat really deletes it.
    chat_threads::Entity::delete_by_id(thread.id).exec(&state.db).await?;
    Ok(StatusCode::NO_CONTENT)
}
