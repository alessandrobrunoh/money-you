//! Imports (3.7): rows already parsed by the client (CSV parser or on-device AI) wait for review, then the
//! selected ones become transactions. No file is uploaded or parsed in v1.
//!
//! Rows under [`REVIEW_THRESHOLD`] confidence can be confirmed only with a corrected quantity; the correction keeps
//! the price implied by the read row (`amount / quantity`), as the mockup does.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{holdings, import_batches, import_rows};
use rust_decimal::{Decimal, dec};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, EntityTrait,
    IntoActiveModel, QueryFilter, QueryOrder, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;
use validator::Validate;

use super::{
    Access, ctx, find_holding, find_instrument, find_platform,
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

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/imports", get(list).post(create))
        .route("/accounts/{account_id}/imports/{id}", get(detail))
        .route("/accounts/{account_id}/imports/{id}/confirm", post(confirm))
        .route("/accounts/{account_id}/imports/{id}/reject", post(reject))
}

// ---------- DTOs ----------

/// One parsed row: the operation it describes and where it goes.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParsedRow {
    /// Existing holding of this account; otherwise matched or created from `instrumentId`.
    pub holding_id: Option<Uuid>,
    pub instrument_id: Option<Uuid>,
    /// Category for a holding created by the import (default: the instrument's).
    pub category_id: Option<Uuid>,
    pub name: Option<String>,
    /// Transaction kind (default `buy`).
    #[serde(default = "default_kind")]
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

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportRowInput {
    /// What was read, kept for review (e.g. `{"text": "2,8 LINK?"}`).
    pub raw: Option<Value>,
    pub parsed: ParsedRow,
    /// 0–1.
    pub confidence: Decimal,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateImport {
    #[validate(length(min = 1, max = 200))]
    pub file_name: String,
    pub source: String,
    pub platform_id: Option<Uuid>,
    pub rows: Vec<ImportRowInput>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectedRow {
    pub id: Uuid,
    /// Corrected quantity (required for rows under the review threshold).
    pub quantity: Option<Decimal>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmImport {
    /// Rows to save; the others are rejected.
    pub rows: Vec<SelectedRow>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRowDto {
    pub id: Uuid,
    pub raw: Value,
    pub parsed: Value,
    pub confidence: Decimal,
    pub needs_review: bool,
    pub status: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportDto {
    pub id: Uuid,
    pub source: String,
    pub file_name: String,
    pub platform_id: Option<Uuid>,
    pub status: String,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
    pub rows: Vec<ImportRowDto>,
    /// Transactions created by `confirm` (only in its response).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub transaction_ids: Vec<Uuid>,
}

// ---------- helpers ----------

async fn find(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    id: Uuid,
) -> ApiResult<import_batches::Model> {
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
    })
}

/// Field name of row `i` for validation errors.
fn row_field(i: usize, field: &str) -> String {
    format!("rows[{i}].{field}")
}

async fn check_row(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    i: usize,
    row: &ImportRowInput,
) -> ApiResult<()> {
    let p = &row.parsed;
    if row.confidence < Decimal::ZERO || row.confidence > Decimal::ONE {
        return Err(invalid(
            &row_field(i, "confidence"),
            "must be between 0 and 1",
        ));
    }
    one_of(&row_field(i, "parsed.kind"), &p.kind, &TxKind::KEYS)?;
    if p.quantity.is_some_and(|q| q <= Decimal::ZERO) {
        return Err(invalid(&row_field(i, "parsed.quantity"), "must be > 0"));
    }
    for (name, v) in [
        ("unitPrice", p.unit_price),
        ("amount", p.amount),
        ("fees", p.fees),
    ] {
        if v.is_some_and(|v| v < Decimal::ZERO) {
            return Err(invalid(
                &row_field(i, &format!("parsed.{name}")),
                "must be ≥ 0",
            ));
        }
    }
    if p.external_id
        .as_deref()
        .is_some_and(|e| e.starts_with(REVERSAL_PREFIX) || e.len() > 120)
    {
        return Err(invalid(
            &row_field(i, "parsed.externalId"),
            "invalid external id",
        ));
    }
    match (p.holding_id, p.instrument_id) {
        (Some(h), _) => {
            find_holding(db, account_id, h)
                .await
                .map_err(|_| invalid(&row_field(i, "parsed.holdingId"), "unknown holding"))?;
        }
        (None, Some(instrument)) => {
            find_instrument(db, &row_field(i, "parsed.instrumentId"), instrument).await?;
        }
        (None, None) => {
            return Err(invalid(
                &row_field(i, "parsed"),
                "needs a holdingId or an instrumentId",
            ));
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
    let instrument_id = parsed
        .instrument_id
        .ok_or_else(|| invalid("parsed", "needs a holdingId or an instrumentId"))?;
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
        invalid(
            "parsed.categoryId",
            format!("needed to create a holding for {}", instrument.name),
        )
    })?;
    let now = Utc::now();
    let h = holdings::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        platform_id: Set(batch.platform_id),
        connection_id: Set(None),
        instrument_id: Set(Some(instrument.id)),
        category_id: Set(category.id),
        name: Set(parsed
            .name
            .clone()
            .filter(|n| !n.trim().is_empty())
            .unwrap_or(instrument.name)),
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

async fn list(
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

async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ImportDto>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let b = find(&state.db, account_id, id).await?;
    Ok(Json(import_dto(&state.db, b, Vec::new()).await?))
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateImport>,
) -> ApiResult<(StatusCode, Json<ImportDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    one_of("source", &req.source, &SOURCES)?;
    if req.rows.is_empty() || req.rows.len() > MAX_ROWS {
        return Err(invalid(
            "rows",
            format!("between 1 and {MAX_ROWS} rows per import"),
        ));
    }
    if let Some(p) = req.platform_id {
        find_platform(&state.db, "platformId", p).await?;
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

async fn confirm(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<ConfirmImport>,
) -> ApiResult<Json<ImportDto>> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let batch = find(&state.db, account_id, id).await?;
    if batch.status != "pending" {
        return Err(ApiError::Conflict(format!(
            "import already {}",
            batch.status
        )));
    }
    if req.rows.is_empty() {
        return Err(invalid(
            "rows",
            "select at least one row, or reject the import",
        ));
    }
    let rows = rows_of(&state.db, batch.id).await?;
    for (i, sel) in req.rows.iter().enumerate() {
        let row = rows
            .iter()
            .find(|r| r.id == sel.id)
            .ok_or_else(|| invalid(&row_field(i, "id"), "not a row of this import"))?;
        if row.confidence < REVIEW_THRESHOLD && sel.quantity.is_none() {
            return Err(invalid(
                &row_field(i, "quantity"),
                "low-confidence row: confirm or correct the quantity",
            ));
        }
        if sel.quantity.is_some_and(|q| q <= Decimal::ZERO) {
            return Err(invalid(&row_field(i, "quantity"), "must be > 0"));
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
                let parsed: ParsedRow =
                    serde_json::from_value(row.parsed.clone()).map_err(anyhow::Error::from)?;
                let mut parsed = corrected(parsed, sel.quantity);
                let holding_id = resolve_holding(&txn, &ctx, &batch, &parsed).await?;
                let kind = TxKind::parse(&parsed.kind)
                    .ok_or_else(|| invalid("parsed.kind", "unknown kind"))?;
                let mut new =
                    NewTransaction::new(kind, parsed.trade_date.unwrap_or(today).min(today));
                new.quantity = parsed.quantity;
                new.unit_price = parsed.unit_price;
                new.amount = parsed.amount;
                new.fees = parsed.fees.unwrap_or_default();
                new.note = Some(format!("Import {}", batch.file_name));
                new.source = "import";
                new.external_id = parsed.external_id.clone();
                let (t, _) =
                    tx::record(&txn, account_id, Some(ctx.person_id()), holding_id, new).await?;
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

async fn reject(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ImportDto>> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let batch = find(&state.db, account_id, id).await?;
    if batch.status != "pending" {
        return Err(ApiError::Conflict(format!(
            "import already {}",
            batch.status
        )));
    }
    let txn = state.db.begin().await?;
    import_rows::Entity::update_many()
        .col_expr(
            import_rows::Column::Status,
            sea_orm::sea_query::Expr::value("rejected"),
        )
        .filter(import_rows::Column::BatchId.eq(batch.id))
        .exec(&txn)
        .await?;
    let mut b = batch.into_active_model();
    b.status = Set("rejected".into());
    let batch = b.update(&txn).await?;
    audit::Event::on(&ctx, "import.rejected", Some(id))
        .record(&txn)
        .await?;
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
