//! `/agent/memory` (7.12): what the agent remembers, visible and deletable.
//!
//! Personal entries (`person_id` = caller) belong to the caller. Household-wide entries have no person; their
//! author is `created_by`. Rows written before that column existed carry the author in `source` as
//! `user:<person id>` and are still honoured. The caller may edit (`PATCH`: `text`, `kind`) and delete their own
//! entries and the household-wide ones they created; household admins may also edit and delete any household-wide
//! entry.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch},
};
use chrono::{DateTime, FixedOffset, Utc};
use entity::memory_entries;
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set, TransactionTrait,
    sea_query::Condition,
};
use serde::{Deserialize, Serialize};
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::shared::{self, AgentScope, validation};
use crate::{
    auth::AuthUser,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/agent/memory", get(list).post(create))
        .route("/agent/memory/{id}", patch(update).delete(remove))
}

pub(super) fn openapi() -> utoipa::openapi::OpenApi {
    #[derive(OpenApi)]
    #[openapi(paths(list, create, update, remove), components(schemas(MemoryDto, CreateMemory, UpdateMemory)))]
    struct Doc;
    Doc::openapi()
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentMemoryEntry)]
pub struct MemoryDto {
    pub id: Uuid,
    /// `preference`, `pattern` or `fact`.
    #[schema(example = "preference")]
    pub kind: String,
    pub text: String,
    /// `personal` or `household`.
    #[schema(value_type = String, example = "personal")]
    pub scope: &'static str,
    /// `user` when a person wrote it, otherwise what the agent inferred it from.
    #[schema(example = "user")]
    pub source: String,
    /// The person who wrote the entry (unknown for entries the agent inferred or that predate the column).
    pub created_by: Option<Uuid>,
    /// 0–1.
    pub confidence: Decimal,
    /// Whether the caller may edit and delete it.
    pub deletable: bool,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = CreateAgentMemoryEntry)]
pub struct CreateMemory {
    /// `preference`, `pattern` or `fact`.
    #[schema(example = "preference")]
    pub kind: String,
    #[validate(length(min = 1, max = 500, message = "Il ricordo deve avere da 1 a 500 caratteri"))]
    #[schema(min_length = 1, max_length = 500, example = "Preferisco report brevi")]
    pub text: String,
    /// `personal` (default) or `household`.
    #[schema(example = "personal")]
    pub scope: Option<String>,
}

/// Pass `text`, `kind` or both.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = UpdateAgentMemoryEntry)]
pub struct UpdateMemory {
    /// `preference`, `pattern` or `fact`.
    pub kind: Option<String>,
    #[validate(length(min = 1, max = 500, message = "Il ricordo deve avere da 1 a 500 caratteri"))]
    #[schema(min_length = 1, max_length = 500)]
    pub text: Option<String>,
}

fn validate_kind(kind: &str) -> ApiResult<()> {
    if matches!(kind, "preference" | "pattern" | "fact") {
        Ok(())
    } else {
        Err(validation("kind", "Usa `preference`, `pattern` o `fact`"))
    }
}

/// How rows written before `created_by` existed named their author.
fn legacy_author_tag(person_id: Uuid) -> String {
    format!("user:{person_id}")
}

/// Who may edit or delete an entry: its owner (personal), its author or a household admin (household-wide).
fn can_delete(scope: &AgentScope, m: &memory_entries::Model) -> bool {
    match m.person_id {
        Some(p) => p == scope.person_id(),
        None => {
            m.created_by == Some(scope.person_id())
                || m.source == legacy_author_tag(scope.person_id())
                || scope.hh.is_admin()
        }
    }
}

fn to_dto(scope: &AgentScope, m: memory_entries::Model) -> MemoryDto {
    let deletable = can_delete(scope, &m);
    let legacy_author = m.source.strip_prefix("user:").and_then(|id| id.parse::<Uuid>().ok());
    let created_by = m.created_by.or(legacy_author);
    let source = if m.source.starts_with("user:") { "user".to_owned() } else { m.source };
    MemoryDto {
        id: m.id,
        kind: m.kind,
        text: m.text,
        scope: if m.person_id.is_some() { "personal" } else { "household" },
        source,
        created_by,
        confidence: m.confidence,
        deletable,
        created_at: m.created_at,
    }
}

/// The caller's personal entries and the household-wide ones, newest first.
#[utoipa::path(
    get,
    path = "/agent/memory",
    operation_id = "listAgentMemory",
    tag = "agent",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Cosa ricorda l'agente", body = [MemoryDto]),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<MemoryDto>>> {
    let scope = shared::scope(&state.db, &user).await?;
    let rows = memory_entries::Entity::find()
        .filter(memory_entries::Column::HouseholdId.eq(scope.household_id()))
        .filter(
            Condition::any()
                .add(memory_entries::Column::PersonId.is_null())
                .add(memory_entries::Column::PersonId.eq(scope.person_id())),
        )
        .order_by_desc(memory_entries::Column::CreatedAt)
        .all(&state.db)
        .await?;
    Ok(Json(rows.into_iter().map(|m| to_dto(&scope, m)).collect()))
}

/// Tell the agent something to remember, for the caller only or for the whole household.
#[utoipa::path(
    post,
    path = "/agent/memory",
    operation_id = "createAgentMemoryEntry",
    tag = "agent",
    security(("bearer" = [])),
    request_body = CreateMemory,
    responses(
        (status = 201, description = "Ricordo salvato", body = MemoryDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Tipo, testo o ambito non validi", body = crate::openapi::ErrorResponse),
    )
)]
async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateMemory>,
) -> ApiResult<(StatusCode, Json<MemoryDto>)> {
    req.validate()?;
    validate_kind(&req.kind)?;
    let household_wide = match req.scope.as_deref() {
        None | Some("personal") => false,
        Some("household") => true,
        Some(_) => return Err(validation("scope", "Usa `personal` o `household`")),
    };
    let scope = shared::scope(&state.db, &user).await?;
    let txn = state.db.begin().await?;
    let saved = memory_entries::ActiveModel {
        id: Set(Uuid::now_v7()),
        household_id: Set(scope.household_id()),
        person_id: Set((!household_wide).then(|| scope.person_id())),
        kind: Set(req.kind),
        text: Set(req.text.trim().to_owned()),
        source: Set("user".into()),
        confidence: Set(Decimal::ONE),
        created_at: Set(Utc::now().into()),
        created_by: Set(Some(scope.person_id())),
    }
    .insert(&txn)
    .await?;
    shared::audit_household(&txn, &scope, None, "agent.memory_created", Some(saved.id), None).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(to_dto(&scope, saved))))
}

/// An entry the caller may change; 404 for another person's personal entry, 403 when only its author or an admin
/// may.
async fn editable_entry(state: &AppState, scope: &AgentScope, id: Uuid) -> ApiResult<memory_entries::Model> {
    let entry = memory_entries::Entity::find_by_id(id)
        .filter(memory_entries::Column::HouseholdId.eq(scope.household_id()))
        .one(&state.db)
        .await?
        // Another person's personal memory is not even visible.
        .filter(|m| m.person_id.is_none_or(|p| p == scope.person_id()))
        .ok_or(ApiError::NotFound("memory entry"))?;
    if !can_delete(scope, &entry) {
        return Err(ApiError::forbidden("memory.author"));
    }
    Ok(entry)
}

/// Correct an entry in place (`text`, `kind`); its scope, source and author stay.
#[utoipa::path(
    patch,
    path = "/agent/memory/{id}",
    operation_id = "updateAgentMemoryEntry",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Ricordo")),
    request_body = UpdateMemory,
    responses(
        (status = 200, description = "Ricordo corretto", body = MemoryDto),
        (status = 400, description = "Né `text` né `kind`", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`memory.author`: solo chi l'ha scritto o un titolare", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Ricordo non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Tipo o testo non validi", body = crate::openapi::ErrorResponse),
    )
)]
async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateMemory>,
) -> ApiResult<Json<MemoryDto>> {
    req.validate()?;
    if let Some(kind) = &req.kind {
        validate_kind(kind)?;
    }
    let text = req.text.as_deref().map(str::trim);
    if text.is_some_and(str::is_empty) {
        return Err(validation("text", "Il ricordo non può essere vuoto"));
    }
    if text.is_none() && req.kind.is_none() {
        return Err(ApiError::BadRequest("Indica almeno `text` o `kind`".into()));
    }
    let scope = shared::scope(&state.db, &user).await?;
    let entry = editable_entry(&state, &scope, id).await?;
    let mut am = entry.into_active_model();
    if let Some(kind) = req.kind {
        am.kind = Set(kind);
    }
    if let Some(text) = text {
        am.text = Set(text.to_owned());
    }
    let txn = state.db.begin().await?;
    let saved = am.update(&txn).await?;
    // Like deletion, the text stays out of the audit trail.
    shared::audit_household(&txn, &scope, None, "agent.memory_updated", Some(saved.id), None).await?;
    txn.commit().await?;
    Ok(Json(to_dto(&scope, saved)))
}

/// Forget an entry; its text is not kept anywhere, the audit trail included.
#[utoipa::path(
    delete,
    path = "/agent/memory/{id}",
    operation_id = "deleteAgentMemoryEntry",
    tag = "agent",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Ricordo")),
    responses(
        (status = 204, description = "Ricordo eliminato"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`memory.author`: solo chi l'ha scritto o un titolare", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Ricordo non trovato", body = crate::openapi::ErrorResponse),
    )
)]
async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let scope = shared::scope(&state.db, &user).await?;
    let entry = editable_entry(&state, &scope, id).await?;
    let txn = state.db.begin().await?;
    memory_entries::Entity::delete_by_id(entry.id).exec(&txn).await?;
    // The text is not copied into the audit trail: forgetting must really forget.
    shared::audit_household(&txn, &scope, None, "agent.memory_deleted", Some(entry.id), None).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
