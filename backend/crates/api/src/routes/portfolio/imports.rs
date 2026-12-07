//! Imports (3.7): rows wait for review, then the selected ones become transactions. Rows come either already
//! parsed by the client (on-device AI, `POST /imports`) or from a bank/broker CSV export parsed here
//! (`POST /imports/csv`, see [`csv_parse`]): each line is matched to the catalog by ISIN, ticker or name and gets a
//! confidence that drops for weaker matches, inferred fields and warnings.
//!
//! Rows under [`REVIEW_THRESHOLD`] confidence can be confirmed only with a corrected quantity; the correction keeps
//! the price implied by the read row (`amount / quantity`), as the mockup does.

use std::collections::{HashMap, HashSet};

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{holdings, import_batches, import_rows, instruments, transactions};
use rust_decimal::{Decimal, dec};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, Set, TransactionTrait,
    sea_query::{Expr, Func},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{
    Access, MUST_BE_POSITIVE, NOT_NEGATIVE, UNKNOWN_KIND,
    csv_parse::{self, CsvLine, Detection},
    ctx, find_holding, find_instrument, find_platform,
    holdings_routes::default_category,
    invalid, one_of,
    transactions::{self as tx, NewTransaction, REVERSAL_PREFIX},
};
use crate::{
    audit,
    auth::AuthUser,
    authz::AccountCtx,
    domain::position::TxKind,
    error::{ApiError, ApiResult},
    state::AppState,
};

pub const SOURCES: [&str; 2] = ["csv", "screenshot_ai"];
/// Below this confidence (0–1) a row needs a correction before it can be confirmed.
pub const REVIEW_THRESHOLD: Decimal = dec!(0.9);
const MAX_ROWS: usize = 500;
/// Largest CSV text accepted by `POST /imports/csv`.
pub const MAX_CSV_BYTES: usize = 2 * 1024 * 1024;
/// Room for the JSON envelope and escaping around the CSV text (the body limit is checked before parsing).
const CSV_BODY_OVERHEAD: usize = 1024 * 1024;
/// Confidence lost when the instrument is matched only by ticker, only by name, or not at all.
const PENALTY_TICKER: Decimal = dec!(0.05);
const PENALTY_NAME: Decimal = dec!(0.25);
const PENALTY_UNMATCHED: Decimal = dec!(0.6);
/// Confidence lost per field the parser had to infer and per warning.
const PENALTY_INFERRED: Decimal = dec!(0.1);
const PENALTY_WARNING: Decimal = dec!(0.15);
/// Rows already imported (same external id on the holding) are kept but flagged.
const PENALTY_DUPLICATE: Decimal = dec!(0.8);
const MIN_CONFIDENCE: Decimal = dec!(0.05);
const HOLDING_OR_INSTRUMENT: &str = "Indica una posizione o uno strumento";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/imports", get(list).post(create))
        .route(
            "/accounts/{account_id}/imports/csv",
            post(create_csv).layer(DefaultBodyLimit::max(MAX_CSV_BYTES + CSV_BODY_OVERHEAD)),
        )
        .route("/accounts/{account_id}/imports/{id}", get(detail))
        .route("/accounts/{account_id}/imports/{id}/confirm", post(confirm))
        .route("/accounts/{account_id}/imports/{id}/reject", post(reject))
}

// ---------- DTOs ----------

/// One parsed row: the operation it describes and where it goes.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = ImportParsedRow)]
pub struct ParsedRow {
    /// Existing holding of this account; otherwise matched or created from `instrumentId`.
    pub holding_id: Option<Uuid>,
    pub instrument_id: Option<Uuid>,
    /// Category for a holding created by the import (default: the instrument's).
    pub category_id: Option<Uuid>,
    pub name: Option<String>,
    /// Transaction kind (default `buy`).
    #[serde(default = "default_kind")]
    #[schema(default = "buy", example = "buy")]
    pub kind: String,
    pub trade_date: Option<NaiveDate>,
    pub quantity: Option<Decimal>,
    pub unit_price: Option<Decimal>,
    pub amount: Option<Decimal>,
    pub fees: Option<Decimal>,
    pub external_id: Option<String>,
}

fn default_kind() -> String {
    "buy".into()
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportRowInput {
    /// What was read, kept for review (e.g. `{"text": "2,8 LINK?"}`).
    #[schema(value_type = Option<Object>, example = json!({ "text": "2,8 LINK?" }))]
    pub raw: Option<Value>,
    pub parsed: ParsedRow,
    /// 0–1.
    #[schema(example = 0.95)]
    pub confidence: Decimal,
}

/// Rows already parsed by the client (on-device AI), to review before confirming.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateImport {
    #[validate(length(min = 1, max = 200, message = "Il nome del file deve avere da 1 a 200 caratteri"))]
    #[schema(min_length = 1, max_length = 200, example = "estratto-conto.png")]
    pub file_name: String,
    /// `csv` or `screenshot_ai`.
    #[schema(example = "screenshot_ai")]
    pub source: String,
    pub platform_id: Option<Uuid>,
    /// 1–500 rows.
    pub rows: Vec<ImportRowInput>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = ImportSelectedRow)]
pub struct SelectedRow {
    pub id: Uuid,
    /// Corrected quantity (required for rows under the review threshold).
    pub quantity: Option<Decimal>,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmImport {
    /// Rows to save; the others are rejected.
    pub rows: Vec<SelectedRow>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportRow)]
pub struct ImportRowDto {
    pub id: Uuid,
    /// What was read, as sent or as the CSV line's `header → value`.
    #[schema(value_type = Object)]
    pub raw: Value,
    /// An `ImportParsedRow`.
    #[schema(value_type = Object)]
    pub parsed: Value,
    /// 0–1.
    pub confidence: Decimal,
    /// Under the review threshold (0.9): confirm only with a corrected quantity.
    pub needs_review: bool,
    /// `pending`, `confirmed`, `rejected`.
    #[schema(example = "pending")]
    pub status: String,
}

/// An import batch and its rows.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioImport)]
pub struct ImportDto {
    pub id: Uuid,
    /// `csv` or `screenshot_ai`.
    pub source: String,
    pub file_name: String,
    pub platform_id: Option<Uuid>,
    /// `pending`, `confirmed`, `rejected`.
    #[schema(example = "pending")]
    pub status: String,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
    pub rows: Vec<ImportRowDto>,
    /// Transactions created by `confirm` (only in its response).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub transaction_ids: Vec<Uuid>,
    /// What the CSV parser detected (only in the response of `POST /imports/csv`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub csv: Option<Detection>,
}

/// A bank or broker CSV export, parsed and matched to the catalog by the server.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CsvImport {
    #[validate(length(min = 1, max = 200, message = "Il nome del file deve avere da 1 a 200 caratteri"))]
    #[schema(min_length = 1, max_length = 200, example = "movimenti.csv")]
    pub file_name: String,
    pub platform_id: Option<Uuid>,
    /// The CSV text (at most 2 MB).
    pub content: String,
}

// ---------- helpers ----------

async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<import_batches::Model> {
    import_batches::Entity::find_by_id(id)
        .filter(import_batches::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("import"))
}

async fn rows_of(db: &impl ConnectionTrait, batch_id: Uuid) -> ApiResult<Vec<import_rows::Model>> {
    Ok(import_rows::Entity::find()
        .filter(import_rows::Column::BatchId.eq(batch_id))
        .order_by_asc(import_rows::Column::Id)
        .all(db)
        .await?)
}

fn row_dto(r: import_rows::Model) -> ImportRowDto {
    ImportRowDto {
        id: r.id,
        raw: r.raw,
        parsed: r.parsed,
        needs_review: r.confidence < REVIEW_THRESHOLD,
        confidence: r.confidence,
        status: r.status,
    }
}

async fn import_dto(
    db: &impl ConnectionTrait,
    b: import_batches::Model,
    transaction_ids: Vec<Uuid>,
) -> ApiResult<ImportDto> {
    let rows = rows_of(db, b.id).await?.into_iter().map(row_dto).collect();
    Ok(ImportDto {
        id: b.id,
        source: b.source,
        file_name: b.file_name,
        platform_id: b.platform_id,
        status: b.status,
        created_by: b.created_by,
        created_at: b.created_at,
        rows,
        transaction_ids,
        csv: None,
    })
}

/// 409 for an import that was already confirmed or rejected.
fn already_closed(batch: &import_batches::Model) -> ApiError {
    let message = match batch.status.as_str() {
        "confirmed" => "L'importazione è già stata confermata",
        "rejected" => "L'importazione è già stata scartata",
        _ => "L'importazione è già chiusa",
    };
    ApiError::Conflict(message.into())
}

/// Field name of row `i` for validation errors.
fn row_field(i: usize, field: &str) -> String {
    format!("rows[{i}].{field}")
}

async fn check_row(db: &impl ConnectionTrait, account_id: Uuid, i: usize, row: &ImportRowInput) -> ApiResult<()> {
    let p = &row.parsed;
    if row.confidence < Decimal::ZERO || row.confidence > Decimal::ONE {
        return Err(invalid(&row_field(i, "confidence"), "L'affidabilità deve essere tra 0 e 1"));
    }
    one_of(&row_field(i, "parsed.kind"), &p.kind, &TxKind::KEYS)?;
    if p.quantity.is_some_and(|q| q <= Decimal::ZERO) {
        return Err(invalid(&row_field(i, "parsed.quantity"), MUST_BE_POSITIVE));
    }
    for (name, v) in [("unitPrice", p.unit_price), ("amount", p.amount), ("fees", p.fees)] {
        if v.is_some_and(|v| v < Decimal::ZERO) {
            return Err(invalid(&row_field(i, &format!("parsed.{name}")), NOT_NEGATIVE));
        }
    }
    if p.external_id.as_deref().is_some_and(|e| e.starts_with(REVERSAL_PREFIX) || e.len() > 120) {
        return Err(invalid(&row_field(i, "parsed.externalId"), "Identificativo esterno non valido"));
    }
    match (p.holding_id, p.instrument_id) {
        (Some(h), _) => {
            find_holding(db, account_id, h)
                .await
                .map_err(|_| invalid(&row_field(i, "parsed.holdingId"), "Posizione non trovata"))?;
        }
        (None, Some(instrument)) => {
            find_instrument(db, &row_field(i, "parsed.instrumentId"), instrument).await?;
        }
        (None, None) => {
            return Err(invalid(&row_field(i, "parsed"), HOLDING_OR_INSTRUMENT));
        }
    }
    Ok(())
}

/// The holding a confirmed row goes to: the given one, an open one on the same instrument and platform, or a new one.
async fn resolve_holding(
    db: &DatabaseTransaction,
    ctx: &AccountCtx,
    batch: &import_batches::Model,
    parsed: &ParsedRow,
) -> ApiResult<Uuid> {
    let account_id = ctx.account_id();
    if let Some(h) = parsed.holding_id {
        return Ok(find_holding(db, account_id, h).await?.id);
    }
    let instrument_id = parsed.instrument_id.ok_or_else(|| invalid("parsed", HOLDING_OR_INSTRUMENT))?;
    let mut existing = holdings::Entity::find()
        .filter(holdings::Column::AccountId.eq(account_id))
        .filter(holdings::Column::InstrumentId.eq(instrument_id))
        .filter(holdings::Column::ClosedAt.is_null());
    existing = match batch.platform_id {
        Some(p) => existing.filter(holdings::Column::PlatformId.eq(p)),
        None => existing.filter(holdings::Column::PlatformId.is_null()),
    };
    if let Some(h) = existing.one(db).await? {
        return Ok(h.id);
    }
    let instrument = find_instrument(db, "parsed.instrumentId", instrument_id).await?;
    let category = match parsed.category_id {
        Some(c) => {
            entity::asset_categories::Entity::find_by_id(c)
                .filter(entity::asset_categories::Column::AccountId.eq(account_id))
                .one(db)
                .await?
        }
        None => default_category(db, account_id, &instrument).await?,
    }
    .ok_or_else(|| {
        invalid("parsed.categoryId", format!("Scegli una categoria per creare la posizione su {}", instrument.name))
    })?;
    let now = Utc::now();
    let h = holdings::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        platform_id: Set(batch.platform_id),
        connection_id: Set(None),
        instrument_id: Set(Some(instrument.id)),
        category_id: Set(category.id),
        name: Set(parsed.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or(instrument.name)),
        location: Set(String::new()),
        kind: Set("security".into()),
        quantity: Set(Some(Decimal::ZERO)),
        avg_price: Set(None),
        balance: Set(None),
        manual_value: Set(None),
        interest_rate: Set(None),
        closed_at: Set(None),
        created_at: Set(now.into()),
        updated_at: Set(now.into()),
    }
    .insert(db)
    .await?;
    audit::Event::on(ctx, "holding.created", Some(h.id))
        .after(serde_json::json!({ "source": "import", "batchId": batch.id }))
        .record(db)
        .await?;
    Ok(h.id)
}

/// Apply a quantity correction, keeping the price implied by the read row.
fn corrected(mut p: ParsedRow, quantity: Option<Decimal>) -> ParsedRow {
    let Some(q) = quantity else { return p };
    let implied = p.unit_price.or_else(|| match (p.amount, p.quantity) {
        (Some(a), Some(read)) if read > Decimal::ZERO => Some(a / read),
        _ => None,
    });
    if let Some(price) = implied {
        p.amount = Some(crate::domain::valuation::money(price * q));
        p.unit_price = Some(price.round_dp(4));
    }
    p.quantity = Some(q);
    p
}

// ---------- handlers ----------

/// The account's imports, newest first, with their rows.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/imports",
    operation_id = "listImports",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Importazioni", body = Vec<ImportDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<ImportDto>>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let batches = import_batches::Entity::find()
        .filter(import_batches::Column::AccountId.eq(account_id))
        .order_by_desc(import_batches::Column::CreatedAt)
        .all(&state.db)
        .await?;
    let mut out = Vec::with_capacity(batches.len());
    for b in batches {
        out.push(import_dto(&state.db, b, Vec::new()).await?);
    }
    Ok(Json(out))
}

/// One import with its rows.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/imports/{id}",
    operation_id = "getImport",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Importazione"),
    ),
    responses(
        (status = 200, description = "Importazione", body = ImportDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o importazione non trovati", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ImportDto>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let b = find(&state.db, account_id, id).await?;
    Ok(Json(import_dto(&state.db, b, Vec::new()).await?))
}

/// Start an import from rows parsed by the client; they wait for review.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/imports",
    operation_id = "createImport",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateImport,
    responses(
        (status = 201, description = "Importazione in attesa di revisione", body = ImportDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Origine, righe, posizioni o strumenti non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateImport>,
) -> ApiResult<(StatusCode, Json<ImportDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    one_of("source", &req.source, &SOURCES)?;
    if req.rows.is_empty() || req.rows.len() > MAX_ROWS {
        return Err(invalid("rows", format!("Da 1 a {MAX_ROWS} righe per importazione")));
    }
    if let Some(p) = req.platform_id {
        find_platform(&state.db, ctx.household_id(), "platformId", p).await?;
    }
    for (i, row) in req.rows.iter().enumerate() {
        check_row(&state.db, account_id, i, row).await?;
    }
    let txn = state.db.begin().await?;
    let batch = import_batches::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        platform_id: Set(req.platform_id),
        source: Set(req.source),
        file_name: Set(req.file_name.trim().to_owned()),
        status: Set("pending".into()),
        created_by: Set(Some(ctx.person_id())),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    for row in req.rows {
        import_rows::ActiveModel {
            id: Set(Uuid::now_v7()),
            batch_id: Set(batch.id),
            raw: Set(row.raw.unwrap_or_else(|| serde_json::json!({}))),
            parsed: Set(serde_json::to_value(&row.parsed).map_err(anyhow::Error::from)?),
            confidence: Set(row.confidence),
            status: Set("pending".into()),
        }
        .insert(&txn)
        .await?;
    }
    let dto = import_dto(&txn, batch, Vec::new()).await?;
    audit::Event::on(&ctx, "import.created", Some(dto.id))
        .after(serde_json::json!({ "fileName": dto.file_name, "source": dto.source, "rows": dto.rows.len() }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// How a CSV line was matched to the catalog.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MatchedBy {
    Isin,
    Ticker,
    Name,
    None,
}

impl MatchedBy {
    fn key(self) -> &'static str {
        match self {
            Self::Isin => "isin",
            Self::Ticker => "ticker",
            Self::Name => "name",
            Self::None => "none",
        }
    }

    fn penalty(self) -> Decimal {
        match self {
            Self::Isin => Decimal::ZERO,
            Self::Ticker => PENALTY_TICKER,
            Self::Name => PENALTY_NAME,
            Self::None => PENALTY_UNMATCHED,
        }
    }
}

/// 1 for a line matched by ISIN with every field read; lower for weaker matches, inferred fields and warnings.
fn csv_confidence(matched: MatchedBy, inferred: usize, warnings: usize, duplicate: bool) -> Decimal {
    let mut c = Decimal::ONE
        - matched.penalty()
        - PENALTY_INFERRED * Decimal::from(inferred)
        - PENALTY_WARNING * Decimal::from(warnings);
    if duplicate {
        c -= PENALTY_DUPLICATE;
    }
    c.clamp(MIN_CONFIDENCE, Decimal::ONE)
}

/// A stable id for a CSV line (same content → same id, repeated identical lines numbered), so importing the same
/// file twice is caught by the unique `(holding, external_id)` index.
fn csv_external_id(line: &CsvLine, seen: &mut HashMap<String, usize>) -> String {
    let content: Vec<&str> = line.fields.iter().map(|(_, v)| v.trim()).collect();
    let key = content.join("\u{1f}");
    let n = seen.entry(key.clone()).or_default();
    *n += 1;
    let digest = Sha256::digest(format!("{key}\u{1e}{n}").as_bytes());
    format!("csv:{}", &hex::encode(digest)[..24])
}

/// `POST /imports/csv`: parse a bank or broker export into a pending import (the same review and confirm flow).
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/imports/csv",
    operation_id = "createCsvImport",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CsvImport,
    responses(
        (status = 201, description = "Importazione in attesa di revisione, con quanto rilevato nel file", body = ImportDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "File vuoto, troppo grande, illeggibile o con troppe operazioni", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create_csv(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CsvImport>,
) -> ApiResult<(StatusCode, Json<ImportDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    if req.content.len() > MAX_CSV_BYTES {
        return Err(invalid("content", "File troppo grande (massimo 2 MB)"));
    }
    if req.content.trim().is_empty() {
        return Err(invalid("content", "Il file è vuoto"));
    }
    if let Some(p) = req.platform_id {
        find_platform(&state.db, ctx.household_id(), "platformId", p).await?;
    }
    let (detection, lines) = csv_parse::parse(&req.content).map_err(|m| invalid("content", m))?;
    if lines.is_empty() || lines.len() > MAX_ROWS {
        return Err(invalid("content", format!("Da 1 a {MAX_ROWS} operazioni per importazione")));
    }

    // Catalog matches: ISIN, then ticker, then exact name (case-insensitive).
    use sea_orm::sea_query::ExprTrait;
    let db = &state.db;
    let isins: Vec<String> = lines.iter().filter_map(|l| l.isin.clone()).collect();
    let tickers: Vec<String> = lines.iter().filter_map(|l| l.ticker.clone()).collect();
    let names: Vec<String> = lines.iter().filter_map(|l| l.name.as_ref().map(|n| n.to_lowercase())).collect();
    let mut by_isin: HashMap<String, instruments::Model> = HashMap::new();
    let mut by_ticker: HashMap<String, instruments::Model> = HashMap::new();
    let mut by_name: HashMap<String, instruments::Model> = HashMap::new();
    if !isins.is_empty() {
        for i in instruments::Entity::find().filter(instruments::Column::Isin.is_in(isins)).all(db).await? {
            if let Some(isin) = i.isin.clone() {
                by_isin.insert(isin.to_uppercase(), i);
            }
        }
    }
    if !tickers.is_empty() {
        let upper = Expr::expr(Func::upper(Expr::col(instruments::Column::Ticker)));
        for i in instruments::Entity::find().filter(upper.is_in(tickers)).all(db).await? {
            by_ticker.insert(i.ticker.to_uppercase(), i);
        }
    }
    if !names.is_empty() {
        let lower = Expr::expr(Func::lower(Expr::col(instruments::Column::Name)));
        for i in instruments::Entity::find().filter(lower.is_in(names)).all(db).await? {
            by_name.insert(i.name.to_lowercase(), i);
        }
    }

    let mut seen = HashMap::new();
    let mut prepared = Vec::with_capacity(lines.len());
    for line in &lines {
        let (instrument, matched) = if let Some(i) = line.isin.as_ref().and_then(|k| by_isin.get(k)) {
            (Some(i), MatchedBy::Isin)
        } else if let Some(i) = line.ticker.as_ref().and_then(|k| by_ticker.get(k)) {
            (Some(i), MatchedBy::Ticker)
        } else if let Some(i) = line.name.as_ref().and_then(|k| by_name.get(&k.to_lowercase())) {
            (Some(i), MatchedBy::Name)
        } else {
            (None, MatchedBy::None)
        };
        let parsed = ParsedRow {
            holding_id: None,
            instrument_id: instrument.map(|i| i.id),
            category_id: None,
            name: line.name.clone().or_else(|| instrument.map(|i| i.name.clone())),
            kind: line.kind.to_owned(),
            trade_date: line.date,
            quantity: line.quantity.filter(|q| *q > Decimal::ZERO),
            unit_price: line.price,
            amount: line.amount.map(|a| a.abs()),
            fees: line.fees,
            external_id: Some(csv_external_id(line, &mut seen)),
        };
        prepared.push((line, parsed, matched));
    }
    let ids: Vec<String> = prepared.iter().filter_map(|(_, p, _)| p.external_id.clone()).collect();
    let already: HashSet<String> = transactions::Entity::find()
        .filter(transactions::Column::AccountId.eq(account_id))
        .filter(transactions::Column::ExternalId.is_in(ids))
        .all(db)
        .await?
        .into_iter()
        .filter_map(|t| t.external_id)
        .collect();

    let txn = state.db.begin().await?;
    let batch = import_batches::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        platform_id: Set(req.platform_id),
        source: Set("csv".into()),
        file_name: Set(req.file_name.trim().to_owned()),
        status: Set("pending".into()),
        created_by: Set(Some(ctx.person_id())),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await?;
    for (line, parsed, matched) in prepared {
        let duplicate = parsed.external_id.as_ref().is_some_and(|e| already.contains(e));
        let mut warnings = line.warnings.clone();
        if matched == MatchedBy::None {
            warnings.push("strumento non trovato nel catalogo: scegli la posizione o scarta la riga".into());
        }
        if duplicate {
            warnings.push("operazione già importata".into());
        }
        let confidence = csv_confidence(matched, line.inferred.len(), line.warnings.len(), duplicate);
        let fields: serde_json::Map<String, Value> =
            line.fields.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect();
        import_rows::ActiveModel {
            id: Set(Uuid::now_v7()),
            batch_id: Set(batch.id),
            raw: Set(serde_json::json!({
                "line": line.line,
                "fields": fields,
                "matchedBy": matched.key(),
                "inferred": line.inferred,
                "warnings": warnings,
                "duplicate": duplicate,
            })),
            parsed: Set(serde_json::to_value(&parsed).map_err(anyhow::Error::from)?),
            confidence: Set(confidence),
            status: Set("pending".into()),
        }
        .insert(&txn)
        .await?;
    }
    let mut dto = import_dto(&txn, batch, Vec::new()).await?;
    audit::Event::on(&ctx, "import.created", Some(dto.id))
        .after(serde_json::json!({ "fileName": dto.file_name, "source": "csv", "rows": dto.rows.len() }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    dto.csv = Some(detection);
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Save the selected rows as transactions and reject the others.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/imports/{id}/confirm",
    operation_id = "confirmImport",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Importazione"),
    ),
    request_body = ConfirmImport,
    responses(
        (status = 200, description = "Importazione confermata, con i movimenti creati", body = ImportDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto, importazione o posizione non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Importazione già chiusa, posizione chiusa o quote insufficienti", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Nessuna riga scelta, riga estranea o quantità da correggere", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn confirm(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<ConfirmImport>,
) -> ApiResult<Json<ImportDto>> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let batch = find(&state.db, account_id, id).await?;
    if batch.status != "pending" {
        return Err(already_closed(&batch));
    }
    if req.rows.is_empty() {
        return Err(invalid("rows", "Seleziona almeno una riga, oppure scarta l'importazione"));
    }
    let rows = rows_of(&state.db, batch.id).await?;
    for (i, sel) in req.rows.iter().enumerate() {
        let row = rows
            .iter()
            .find(|r| r.id == sel.id)
            .ok_or_else(|| invalid(&row_field(i, "id"), "Questa riga non fa parte dell'importazione"))?;
        if row.confidence < REVIEW_THRESHOLD && sel.quantity.is_none() {
            return Err(invalid(&row_field(i, "quantity"), "Lettura incerta: conferma o correggi la quantità"));
        }
        if sel.quantity.is_some_and(|q| q <= Decimal::ZERO) {
            return Err(invalid(&row_field(i, "quantity"), MUST_BE_POSITIVE));
        }
    }

    let txn = state.db.begin().await?;
    let today = Utc::now().date_naive();
    let mut transaction_ids = Vec::new();
    for row in rows {
        let selected = req.rows.iter().find(|s| s.id == row.id);
        let mut am = row.clone().into_active_model();
        match selected {
            None => am.status = Set("rejected".into()),
            Some(sel) => {
                let parsed: ParsedRow = serde_json::from_value(row.parsed.clone()).map_err(anyhow::Error::from)?;
                let mut parsed = corrected(parsed, sel.quantity);
                let holding_id = resolve_holding(&txn, &ctx, &batch, &parsed).await?;
                let kind = TxKind::parse(&parsed.kind).ok_or_else(|| invalid("parsed.kind", UNKNOWN_KIND))?;
                let mut new = NewTransaction::new(kind, parsed.trade_date.unwrap_or(today).min(today));
                new.quantity = parsed.quantity;
                new.unit_price = parsed.unit_price;
                new.amount = parsed.amount;
                new.fees = parsed.fees.unwrap_or_default();
                new.note = Some(format!("Import {}", batch.file_name));
                new.source = "import";
                new.external_id = parsed.external_id.clone();
                let (t, _) = tx::record(&txn, account_id, Some(ctx.person_id()), holding_id, new).await?;
                transaction_ids.push(t.id);
                parsed.holding_id = Some(holding_id);
                am.parsed = Set(serde_json::to_value(&parsed).map_err(anyhow::Error::from)?);
                am.status = Set("confirmed".into());
            }
        }
        am.update(&txn).await?;
    }
    let mut b = batch.into_active_model();
    b.status = Set("confirmed".into());
    let batch = b.update(&txn).await?;
    let dto = import_dto(&txn, batch, transaction_ids).await?;
    audit::Event::on(&ctx, "import.confirmed", Some(id))
        .after(serde_json::json!({ "transactions": dto.transaction_ids }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Reject the whole import; nothing is saved.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/imports/{id}/reject",
    operation_id = "rejectImport",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Importazione"),
    ),
    responses(
        (status = 200, description = "Importazione scartata", body = ImportDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o importazione non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Importazione già chiusa", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn reject(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ImportDto>> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let batch = find(&state.db, account_id, id).await?;
    if batch.status != "pending" {
        return Err(already_closed(&batch));
    }
    let txn = state.db.begin().await?;
    import_rows::Entity::update_many()
        .col_expr(import_rows::Column::Status, sea_orm::sea_query::Expr::value("rejected"))
        .filter(import_rows::Column::BatchId.eq(batch.id))
        .exec(&txn)
        .await?;
    let mut b = batch.into_active_model();
    b.status = Set("rejected".into());
    let batch = b.update(&txn).await?;
    audit::Event::on(&ctx, "import.rejected", Some(id)).record(&txn).await?;
    let dto = import_dto(&txn, batch, Vec::new()).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn correction_keeps_the_implied_price() {
        let p = ParsedRow {
            holding_id: None,
            instrument_id: None,
            category_id: None,
            name: None,
            kind: "buy".into(),
            trade_date: None,
            quantity: Some(dec!(2.8)),
            unit_price: None,
            amount: Some(dec!(37.42)),
            fees: None,
            external_id: None,
        };
        let c = corrected(p, Some(dec!(3)));
        assert_eq!(c.quantity, Some(dec!(3)));
        // 37.42 / 2.8 = 13.364…; × 3 = 40.09
        assert_eq!(c.amount, Some(dec!(40.09)));
        assert_eq!(c.unit_price, Some(dec!(13.3643)));
    }
}
