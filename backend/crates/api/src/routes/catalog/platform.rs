//! Platforms: the standard catalog (no household, the same for everyone) plus the ones each household adds.
//!
//! - `GET /platforms?kind=&q=`: standard platforms by name, then the caller's household's own by name.
//! - `POST /platforms`: add a custom platform to the caller's household.
//! - `PATCH /platforms/{id}`: rename, retype or recolour a custom platform. Standard ones are read-only (409).
//! - `DELETE /platforms/{id}`: remove a custom platform nothing uses any more.
//!
//! A custom platform exists only for its household: another household's id answers 404 here, and 422 where a
//! request body references it (see [`find_visible`]). Adults and members manage them; minors and external
//! viewers do not (403 `household.member`, as for adding people or accounts).

use crate::extract::Path;
use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use entity::{connections, holdings, import_batches, plan_items, plan_versions, platforms, recurring_investments};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, IntoActiveModel, PaginatorTrait,
    QueryFilter, QueryOrder, QuerySelect, QueryTrait, Set, SqlErr, TransactionTrait,
    sea_query::{Expr, ExprTrait, Func},
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::like_escape;
use crate::{
    audit::{Actor, Event},
    auth::AuthUser,
    authz::{self, HouseholdCtx},
    domain::setup,
    error::{ApiError, ApiResult},
    routes::households::{invalid, validate_color},
    state::AppState,
};

pub const PLATFORM_KINDS: [&str; 6] = ["bank", "broker", "exchange", "wallet", "pension", "other"];

/// A custom platform has no API or bank link: holdings come from CSV imports or manual entries.
const CUSTOM_METHODS: [&str; 2] = ["csv", "manual"];
const DEFAULT_COLOR: &str = "primary";
const MAX_NAME_CHARS: usize = 60;
const MAX_SLUG_LEN: usize = 48;

const DUPLICATE_NAME: &str = "Esiste già una piattaforma con questo nome";
const STANDARD_READ_ONLY: &str = "Le piattaforme standard non si possono modificare né eliminare";

/// Plan versions still in play: their items must keep their platform.
const LIVE_PLAN_STATUSES: [&str; 4] = ["draft", "pending_approval", "scheduled", "active"];

// ---------- DTOs ----------

/// A bank, broker, exchange, wallet or pension fund holdings can live on.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Platform)]
pub struct PlatformDto {
    pub id: Uuid,
    /// Unique among the platforms the household sees; stable when the platform is renamed.
    #[schema(example = "directa")]
    pub slug: String,
    #[schema(example = "Directa")]
    pub name: String,
    /// `bank`, `broker`, `exchange`, `wallet`, `pension`, `other`.
    #[schema(example = "broker")]
    pub kind: String,
    /// How a connection can be made: `api_key`, `psd2`, `csv`, `screenshot_ai`, `manual`, `wallet`.
    #[schema(example = json!(["csv", "manual"]))]
    pub integration_methods: Vec<String>,
    #[schema(example = "DI")]
    pub initials: String,
    /// Theme color token for the platform badge.
    #[schema(example = "primary")]
    pub color: String,
    /// `true` for a platform the household added, `false` for the standard catalog (read-only).
    #[schema(example = false)]
    pub custom: bool,
}

impl From<platforms::Model> for PlatformDto {
    fn from(p: platforms::Model) -> Self {
        Self {
            id: p.id,
            slug: p.slug,
            name: p.name,
            kind: p.kind,
            integration_methods: p.integration_methods,
            initials: p.initials,
            color: p.color,
            custom: p.household_id.is_some(),
        }
    }
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PlatformQuery {
    /// `bank`, `broker`, `exchange`, `wallet`, `pension`, `other`.
    #[param(example = "broker")]
    pub kind: Option<String>,
    /// Part of the name, case-insensitive.
    pub q: Option<String>,
}

/// A platform the household adds next to the standard catalog.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = CreatePlatform)]
pub struct CreatePlatformRequest {
    /// 1–60 characters once trimmed; unique among the platforms the household sees, ignoring case.
    #[schema(example = "Banca Sella", min_length = 1, max_length = 60)]
    pub name: String,
    /// `bank`, `broker`, `exchange`, `wallet`, `pension`, `other`.
    #[schema(example = "bank")]
    pub kind: String,
    /// Theme color token (default `primary`).
    #[schema(example = "secondary", max_length = 32)]
    pub color: Option<String>,
}

/// Fields to change on a custom platform; absent fields stay as they are.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdatePlatform)]
pub struct UpdatePlatformRequest {
    /// 1–60 characters once trimmed. The initials follow the name; the slug does not change.
    #[schema(example = "Banca Sella Private", min_length = 1, max_length = 60)]
    pub name: Option<String>,
    /// `bank`, `broker`, `exchange`, `wallet`, `pension`, `other`.
    #[schema(example = "broker")]
    pub kind: Option<String>,
    #[schema(example = "tertiary", max_length = 32)]
    pub color: Option<String>,
}

// ---------- helpers shared with other modules ----------

/// Platforms the household can see and use: the standard ones and its own.
pub fn visible_to(household_id: Uuid) -> Condition {
    Condition::any().add(platforms::Column::HouseholdId.is_null()).add(platforms::Column::HouseholdId.eq(household_id))
}

/// A platform the household can use (standard or its own), or `None`, also for another household's platform.
pub async fn find_visible(
    db: &impl ConnectionTrait,
    household_id: Uuid,
    id: Uuid,
) -> ApiResult<Option<platforms::Model>> {
    Ok(platforms::Entity::find_by_id(id).filter(visible_to(household_id)).one(db).await?)
}

// ---------- private helpers ----------

/// The caller's household, if they may manage its platforms: not minors, not external viewers.
async fn manager(state: &AppState, user: &AuthUser) -> ApiResult<HouseholdCtx> {
    let ctx = authz::household(&state.db, user).await?;
    if ctx.person.household_role == "external" || ctx.person.kind == "minor" {
        return Err(ApiError::forbidden("household.member"));
    }
    Ok(ctx)
}

/// One of the household's custom platforms: 404 if it does not see it, 409 for a standard one.
async fn find_custom(db: &impl ConnectionTrait, household_id: Uuid, id: Uuid) -> ApiResult<platforms::Model> {
    let platform = find_visible(db, household_id, id).await?.ok_or(ApiError::NotFound("platform"))?;
    if platform.household_id.is_none() {
        return Err(ApiError::Conflict(STANDARD_READ_ONLY.into()));
    }
    Ok(platform)
}

fn check_name(name: &str) -> ApiResult<String> {
    let name = name.trim();
    let chars = name.chars().count();
    if chars == 0 || chars > MAX_NAME_CHARS {
        return Err(invalid("name", "length", "Il nome deve avere da 1 a 60 caratteri"));
    }
    Ok(name.to_owned())
}

fn check_kind(kind: &str) -> ApiResult<()> {
    if PLATFORM_KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(invalid(
            "kind",
            "one_of",
            "Tipo di piattaforma non valido: scegli banca, broker, exchange, wallet, fondo pensione o altro",
        ))
    }
}

/// 409 if a platform the household sees (standard or its own, `except` aside) has the name, ignoring case.
async fn check_name_free(
    db: &impl ConnectionTrait,
    household_id: Uuid,
    name: &str,
    except: Option<Uuid>,
) -> ApiResult<()> {
    let clashes = platforms::Entity::find()
        .filter(visible_to(household_id))
        .filter(Expr::expr(Func::lower(Expr::col(platforms::Column::Name))).eq(Func::lower(Expr::val(name))))
        .apply_if(except, |q, id| q.filter(platforms::Column::Id.ne(id)))
        .count(db)
        .await?;
    if clashes > 0 { Err(ApiError::Conflict(DUPLICATE_NAME.into())) } else { Ok(()) }
}

/// A URL-friendly key: lowercase ASCII letters and digits joined by dashes ("Banca Sella" → "banca-sella").
fn slugify(name: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in name.chars().flat_map(char::to_lowercase).map(fold_accent) {
        if c.is_ascii_alphanumeric() {
            if gap && !out.is_empty() {
                out.push('-');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out.truncate(MAX_SLUG_LEN);
    let out = out.trim_end_matches('-');
    if out.is_empty() { "piattaforma".into() } else { out.to_owned() }
}

/// Plain letter for the accented ones common in Italian and European names.
fn fold_accent(c: char) -> char {
    match c {
        'à' | 'á' | 'â' | 'ä' | 'ã' | 'å' => 'a',
        'è' | 'é' | 'ê' | 'ë' => 'e',
        'ì' | 'í' | 'î' | 'ï' => 'i',
        'ò' | 'ó' | 'ô' | 'ö' | 'õ' => 'o',
        'ù' | 'ú' | 'û' | 'ü' => 'u',
        'ç' => 'c',
        'ñ' => 'n',
        _ => c,
    }
}

/// A slug for `name` no platform the household sees has yet: `banca-sella`, else `banca-sella-2`, ...
async fn free_slug(db: &impl ConnectionTrait, household_id: Uuid, name: &str) -> ApiResult<String> {
    let base = slugify(name);
    let taken: std::collections::HashSet<String> = platforms::Entity::find()
        .select_only()
        .column(platforms::Column::Slug)
        .filter(visible_to(household_id))
        .filter(platforms::Column::Slug.like(format!("{}%", like_escape(&base))))
        .into_tuple::<String>()
        .all(db)
        .await?
        .into_iter()
        .collect();
    if !taken.contains(&base) {
        return Ok(base);
    }
    Ok((2..).map(|n| format!("{base}-{n}")).find(|s| !taken.contains(s)).unwrap_or(base))
}

/// A unique index caught a concurrent request with the same name (or slug).
fn duplicate_conflict(err: DbErr) -> ApiError {
    match err.sql_err() {
        Some(SqlErr::UniqueConstraintViolation(_)) => ApiError::Conflict(DUPLICATE_NAME.into()),
        _ => err.into(),
    }
}

fn event<'a>(ctx: &HouseholdCtx, action: &'a str, id: Uuid) -> Event<'a> {
    Event {
        household_id: ctx.household_id,
        account_id: None,
        actor: Actor::Person(ctx.person.id),
        action,
        subject_id: Some(id),
        before: None,
        after: None,
    }
}

/// "2 collegamenti e 1 posizione": what still uses a platform.
fn usage_list(uses: &[(u64, &str, &str)]) -> String {
    let parts: Vec<String> = uses
        .iter()
        .filter(|(n, ..)| *n > 0)
        .map(|(n, one, many)| format!("{n} {}", if *n == 1 { one } else { many }))
        .collect();
    match parts.split_last() {
        Some((last, [])) => last.clone(),
        Some((last, rest)) => format!("{} e {last}", rest.join(", ")),
        None => String::new(),
    }
}

// ---------- handlers ----------

/// Standard platforms by name, then the household's own by name; optionally filtered by kind and name.
#[utoipa::path(
    get,
    path = "/platforms",
    operation_id = "listPlatforms",
    tag = "catalog",
    security(("bearer" = [])),
    params(PlatformQuery),
    responses(
        (status = 200, description = "Piattaforme standard e quelle aggiunte dalla famiglia", body = Vec<PlatformDto>),
        (status = 400, description = "Tipo di piattaforma non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list_platforms(
    State(state): State<AppState>,
    user: AuthUser,
    Query(query): Query<PlatformQuery>,
) -> ApiResult<Json<Vec<PlatformDto>>> {
    let visible = match authz::household(&state.db, &user).await {
        Ok(ctx) => visible_to(ctx.household_id),
        // Without a household there is only the standard catalog.
        Err(ApiError::Forbidden(_)) => Condition::all().add(platforms::Column::HouseholdId.is_null()),
        Err(e) => return Err(e),
    };
    let mut select = platforms::Entity::find()
        .filter(visible)
        .order_by_asc(Expr::col(platforms::Column::HouseholdId).is_not_null())
        .order_by_asc(platforms::Column::Name);
    if let Some(kind) = query.kind.as_deref().filter(|k| !k.is_empty()) {
        if !PLATFORM_KINDS.contains(&kind) {
            return Err(ApiError::BadRequest(format!("Tipo di piattaforma «{kind}» non valido")));
        }
        select = select.filter(platforms::Column::Kind.eq(kind));
    }
    if let Some(q) = query.q.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
        let pattern = format!("%{}%", like_escape(&q.to_lowercase()));
        select = select.filter(Expr::expr(Func::lower(Expr::col(platforms::Column::Name))).like(pattern));
    }
    let rows = select.all(&state.db).await?;
    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

/// Add a platform to the household, next to the standard catalog.
#[utoipa::path(
    post,
    path = "/platforms",
    operation_id = "createPlatform",
    tag = "catalog",
    security(("bearer" = [])),
    request_body = CreatePlatformRequest,
    responses(
        (status = 201, description = "Piattaforma aggiunta", body = PlatformDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`household.member`: minorenni ed esterni non gestiscono le piattaforme", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Esiste già una piattaforma con questo nome", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Nome, tipo o colore non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create_platform(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreatePlatformRequest>,
) -> ApiResult<(StatusCode, Json<PlatformDto>)> {
    let ctx = manager(&state, &user).await?;
    let name = check_name(&req.name)?;
    check_kind(&req.kind)?;
    let color = req.color.as_deref().unwrap_or(DEFAULT_COLOR);
    validate_color(color)?;
    check_name_free(&state.db, ctx.household_id, &name, None).await?;
    let slug = free_slug(&state.db, ctx.household_id, &name).await?;

    let txn = state.db.begin().await?;
    let row = platforms::ActiveModel {
        id: Set(Uuid::now_v7()),
        slug: Set(slug),
        initials: Set(setup::initials(&name)),
        name: Set(name),
        kind: Set(req.kind),
        integration_methods: Set(CUSTOM_METHODS.iter().map(|m| (*m).to_owned()).collect()),
        color: Set(color.into()),
        household_id: Set(Some(ctx.household_id)),
    }
    .insert(&txn)
    .await
    .map_err(duplicate_conflict)?;
    let dto = PlatformDto::from(row);
    event(&ctx, "platform.created", dto.id).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Rename, retype or recolour one of the household's platforms.
#[utoipa::path(
    patch,
    path = "/platforms/{id}",
    operation_id = "updatePlatform",
    tag = "catalog",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Piattaforma")),
    request_body = UpdatePlatformRequest,
    responses(
        (status = 200, description = "Piattaforma aggiornata", body = PlatformDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`household.member`: minorenni ed esterni non gestiscono le piattaforme", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Piattaforma non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Piattaforma standard (non modificabile) o nome già usato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Nome, tipo o colore non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update_platform(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdatePlatformRequest>,
) -> ApiResult<Json<PlatformDto>> {
    let ctx = manager(&state, &user).await?;
    let existing = find_custom(&state.db, ctx.household_id, id).await?;
    let name = req.name.as_deref().map(check_name).transpose()?;
    if let Some(kind) = req.kind.as_deref() {
        check_kind(kind)?;
    }
    if let Some(color) = req.color.as_deref() {
        validate_color(color)?;
    }
    if let Some(name) = name.as_deref() {
        check_name_free(&state.db, ctx.household_id, name, Some(id)).await?;
    }

    let before = PlatformDto::from(existing.clone());
    let mut am = existing.into_active_model();
    if let Some(name) = name {
        am.initials = Set(setup::initials(&name));
        am.name = Set(name);
    }
    if let Some(kind) = req.kind {
        am.kind = Set(kind);
    }
    if let Some(color) = req.color {
        am.color = Set(color);
    }
    let txn = state.db.begin().await?;
    let row = am.update(&txn).await.map_err(duplicate_conflict)?;
    let dto = PlatformDto::from(row);
    event(&ctx, "platform.updated", id).before(&before).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Remove one of the household's platforms. Refused while connections, holdings (closed ones too), recurring
/// investments or plans in play use it; past imports and ended plans just lose the reference.
#[utoipa::path(
    delete,
    path = "/platforms/{id}",
    operation_id = "deletePlatform",
    tag = "catalog",
    security(("bearer" = [])),
    params(("id" = Uuid, Path, description = "Piattaforma")),
    responses(
        (status = 204, description = "Piattaforma eliminata"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "`household.member`: minorenni ed esterni non gestiscono le piattaforme", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Piattaforma non trovata", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Piattaforma standard o ancora in uso (il messaggio dice dove)", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn delete_platform(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let ctx = manager(&state, &user).await?;
    let existing = find_custom(&state.db, ctx.household_id, id).await?;
    let db = &state.db;

    let live_plans = plan_versions::Entity::find()
        .select_only()
        .column(plan_versions::Column::Id)
        .filter(plan_versions::Column::Status.is_in(LIVE_PLAN_STATUSES))
        .into_query();
    let uses = [
        (
            connections::Entity::find().filter(connections::Column::PlatformId.eq(id)).count(db).await?,
            "collegamento",
            "collegamenti",
        ),
        (
            holdings::Entity::find().filter(holdings::Column::PlatformId.eq(id)).count(db).await?,
            "posizione",
            "posizioni",
        ),
        (
            recurring_investments::Entity::find()
                .filter(recurring_investments::Column::PlatformId.eq(id))
                .count(db)
                .await?,
            "investimento ricorrente",
            "investimenti ricorrenti",
        ),
        (
            plan_items::Entity::find()
                .filter(plan_items::Column::PlatformId.eq(id))
                .filter(plan_items::Column::PlanVersionId.in_subquery(live_plans))
                .count(db)
                .await?,
            "voce di un piano",
            "voci di piani",
        ),
    ];
    if uses.iter().any(|(n, ..)| *n > 0) {
        return Err(ApiError::Conflict(format!(
            "Non puoi eliminare la piattaforma: è ancora usata da {}",
            usage_list(&uses)
        )));
    }

    let txn = state.db.begin().await?;
    // History keeps its rows: past imports and ended plans simply no longer name the platform.
    import_batches::Entity::update_many()
        .col_expr(import_batches::Column::PlatformId, Expr::value(Option::<Uuid>::None))
        .filter(import_batches::Column::PlatformId.eq(id))
        .exec(&txn)
        .await?;
    plan_items::Entity::update_many()
        .col_expr(plan_items::Column::PlatformId, Expr::value(Option::<Uuid>::None))
        .filter(plan_items::Column::PlatformId.eq(id))
        .exec(&txn)
        .await?;
    platforms::Entity::delete_by_id(id).exec(&txn).await.map_err(|e| match e.sql_err() {
        // Something started using it in the meantime.
        Some(SqlErr::ForeignKeyConstraintViolation(_)) => {
            ApiError::Conflict("Non puoi eliminare la piattaforma: è ancora in uso".into())
        }
        _ => e.into(),
    })?;
    event(&ctx, "platform.deleted", id).before(PlatformDto::from(existing)).record(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::{slugify, usage_list};

    #[test]
    fn slugs_are_ascii_and_dashed() {
        assert_eq!(slugify("Banca Sella"), "banca-sella");
        assert_eq!(slugify("  Crédit Agricole · Italia  "), "credit-agricole-italia");
        assert_eq!(slugify("N26"), "n26");
        assert_eq!(slugify("€€€"), "piattaforma");
        assert!(slugify(&"x".repeat(80)).len() <= 48);
    }

    #[test]
    fn usage_reads_as_a_sentence() {
        assert_eq!(usage_list(&[(1, "posizione", "posizioni")]), "1 posizione");
        assert_eq!(
            usage_list(&[(2, "collegamento", "collegamenti"), (0, "a", "b"), (1, "posizione", "posizioni")]),
            "2 collegamenti e 1 posizione"
        );
        assert_eq!(usage_list(&[(1, "a", "as"), (3, "b", "bs"), (1, "c", "cs")]), "1 a, 3 bs e 1 c");
    }
}
