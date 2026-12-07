//! Append-only transactions. A holding's quantity, average price, balance and manual value are the replay of
//! its transactions ([`crate::domain::position`]), recomputed in the same DB transaction as every insert.
//! Nothing is deleted: `POST /transactions/{id}/reverse` records the opposite entry, tagged
//! `external_id = "reversal:<id>"` (unique per holding, so an entry is reversed at most once), and replay drops
//! both.
//!
//! Other modules that record operations (monthly run, agent) should call [`record`] inside their transaction.

use std::collections::{HashMap, HashSet};

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{holdings, transactions};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, DatabaseTransaction, EntityTrait, IntoActiveModel,
    QueryFilter, QueryOrder, QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    Access, HOLDING_CLOSED, MUST_BE_POSITIVE, NOT_IN_FUTURE, NOT_NEGATIVE, UNKNOWN_KIND, constraint_conflict, ctx,
    find_holding, invalid, one_of,
};
use crate::{
    audit,
    auth::AuthUser,
    domain::{
        format as fmt,
        position::{self, HoldingKind, PositionError, PositionState, Realized, TxKind, TxLine},
    },
    error::{ApiError, ApiResult},
    state::AppState,
};

/// `external_id` prefix that marks a reversal entry.
pub const REVERSAL_PREFIX: &str = "reversal:";
const DEFAULT_PAGE: u64 = 50;
const MAX_PAGE: u64 = 200;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/transactions", get(list).post(create))
        .route("/accounts/{account_id}/transactions/{id}/reverse", post(reverse_handler))
}

// ---------- DTOs ----------

/// One entry of a holding's history. Entries are never edited: a mistake is cancelled by a reversal.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = PortfolioTransaction)]
pub struct TransactionDto {
    pub id: Uuid,
    pub holding_id: Uuid,
    pub holding_name: Option<String>,
    /// `buy`, `sell`, `pac`, `gift`, `deposit`, `withdrawal`, `interest`, `dividend`, `fee`, `tax`, `value_update`,
    /// `transfer_in`, `transfer_out`.
    #[schema(example = "buy")]
    pub kind: String,
    pub trade_date: NaiveDate,
    pub quantity: Option<Decimal>,
    pub unit_price: Option<Decimal>,
    /// EUR.
    pub amount: Decimal,
    pub fees: Decimal,
    pub taxes: Decimal,
    pub note: Option<String>,
    /// `manual`, `sync`, `import`, `plan` or `agent`.
    #[schema(example = "manual")]
    pub source: String,
    pub external_id: Option<String>,
    /// Set on a reversal entry: the entry it cancels.
    pub reversal_of: Option<Uuid>,
    /// Set on a reversed entry: the reversal that cancels it.
    pub reversed_by: Option<Uuid>,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
}

impl TransactionDto {
    pub fn new(t: transactions::Model, holding_name: Option<String>, reversed_by: Option<Uuid>) -> Self {
        Self {
            reversal_of: reversal_target(&t),
            id: t.id,
            holding_id: t.holding_id,
            holding_name,
            kind: t.kind,
            trade_date: t.trade_date,
            quantity: t.quantity,
            unit_price: t.unit_price,
            amount: t.amount,
            fees: t.fees,
            taxes: t.taxes,
            note: t.note,
            source: t.source,
            external_id: t.external_id,
            reversed_by,
            created_by: t.created_by,
            created_at: t.created_at,
        }
    }
}

/// The holding fields a transaction changed.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = HoldingState)]
pub struct HoldingStateDto {
    pub id: Uuid,
    pub quantity: Option<Decimal>,
    pub avg_price: Option<Decimal>,
    pub balance: Option<Decimal>,
    pub manual_value: Option<Decimal>,
}

impl From<&holdings::Model> for HoldingStateDto {
    fn from(h: &holdings::Model) -> Self {
        Self {
            id: h.id,
            quantity: h.quantity,
            avg_price: h.avg_price,
            balance: h.balance,
            manual_value: h.manual_value,
        }
    }
}

/// The recorded entry and the holding it changed.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RecordedTransaction)]
pub struct RecordedDto {
    pub transaction: TransactionDto,
    pub holding: HoldingStateDto,
}

/// A page of transactions, newest first.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TransactionPage {
    pub items: Vec<TransactionDto>,
    /// Pass as `before` to get the next (older) page; `null` on the last page.
    pub next_cursor: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Holding id.
    pub holding: Option<Uuid>,
    /// A transaction kind (`buy`, `sell`, ...).
    pub kind: Option<String>,
    /// Trade date from (included).
    pub from: Option<NaiveDate>,
    /// Trade date to (included).
    pub to: Option<NaiveDate>,
    /// 1–200, default 50.
    #[param(minimum = 1, maximum = 200)]
    pub limit: Option<u64>,
    /// Cursor `YYYY-MM-DD_<uuid>` from `nextCursor`.
    pub before: Option<String>,
}

/// A new entry on a holding. Never moves money: it records what happened elsewhere.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateTransaction {
    pub holding_id: Uuid,
    /// `buy`, `sell`, `pac`, `gift`, `deposit`, `withdrawal`, `interest`, `dividend`, `fee`, `tax`, `value_update`,
    /// `transfer_in`, `transfer_out`.
    #[schema(example = "buy")]
    pub kind: String,
    /// Defaults to today; cannot be in the future.
    pub trade_date: Option<NaiveDate>,
    pub quantity: Option<Decimal>,
    pub unit_price: Option<Decimal>,
    /// Required for cash and manual holdings; for securities defaults to `quantity × unitPrice`.
    pub amount: Option<Decimal>,
    pub fees: Option<Decimal>,
    pub taxes: Option<Decimal>,
    #[validate(length(max = 500, message = "La nota può avere al massimo 500 caratteri"))]
    #[schema(max_length = 500)]
    pub note: Option<String>,
    /// Unique on the holding; the `reversal:` prefix is reserved.
    #[validate(length(min = 1, max = 120, message = "L'identificativo esterno deve avere da 1 a 120 caratteri"))]
    #[schema(min_length = 1, max_length = 120)]
    pub external_id: Option<String>,
}

#[derive(Debug, Default, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schema(as = ReverseTransactionRequest)]
pub struct ReverseRequest {
    #[validate(length(max = 500, message = "La nota può avere al massimo 500 caratteri"))]
    #[schema(max_length = 500)]
    pub note: Option<String>,
}

// ---------- recording (shared) ----------

/// A transaction to record on one holding.
#[derive(Debug, Clone)]
pub struct NewTransaction {
    pub kind: TxKind,
    pub trade_date: NaiveDate,
    pub quantity: Option<Decimal>,
    pub unit_price: Option<Decimal>,
    pub amount: Option<Decimal>,
    pub fees: Decimal,
    pub taxes: Decimal,
    pub note: Option<String>,
    /// `manual`, `sync`, `import`, `plan` or `agent`.
    pub source: &'static str,
    pub external_id: Option<String>,
}

impl NewTransaction {
    pub fn new(kind: TxKind, trade_date: NaiveDate) -> Self {
        Self {
            kind,
            trade_date,
            quantity: None,
            unit_price: None,
            amount: None,
            fees: Decimal::ZERO,
            taxes: Decimal::ZERO,
            note: None,
            source: "manual",
            external_id: None,
        }
    }
}

/// The entry a reversal cancels, from its `external_id`.
pub fn reversal_target(t: &transactions::Model) -> Option<Uuid> {
    t.external_id.as_deref()?.strip_prefix(REVERSAL_PREFIX)?.parse().ok()
}

/// Transactions that count, in trade order: reversal entries and the entries they cancel are left out.
pub fn effective(txs: &[transactions::Model]) -> Vec<&transactions::Model> {
    let reversed: HashSet<Uuid> = txs.iter().filter_map(reversal_target).collect();
    let mut out: Vec<_> = txs.iter().filter(|t| reversal_target(t).is_none() && !reversed.contains(&t.id)).collect();
    out.sort_by_key(|t| (t.trade_date, t.created_at, t.id));
    out
}

pub(crate) fn line(t: &transactions::Model) -> ApiResult<TxLine> {
    let kind = TxKind::parse(&t.kind).ok_or_else(|| anyhow::anyhow!("unknown transaction kind {}", t.kind))?;
    Ok(TxLine { kind, quantity: t.quantity, unit_price: t.unit_price, amount: t.amount, fees: t.fees, taxes: t.taxes })
}

fn holding_kind(h: &holdings::Model) -> ApiResult<HoldingKind> {
    Ok(HoldingKind::parse(&h.kind).ok_or_else(|| anyhow::anyhow!("unknown holding kind {}", h.kind))?)
}

fn position_error(err: PositionError) -> ApiError {
    let qty = |q: Decimal| {
        let q = q.normalize();
        fmt::num(q, q.scale())
    };
    match err {
        PositionError::Oversold { held, requested } => ApiError::Conflict(format!(
            "Non puoi togliere {} quote: in posizione ce ne sono {}",
            qty(requested),
            qty(held)
        )),
        PositionError::NotApplicable { .. } => {
            invalid("kind", "Questa operazione non si può registrare su questo tipo di posizione")
        }
        PositionError::MissingQuantity(_) => invalid("quantity", "Indica una quantità maggiore di zero"),
        PositionError::MissingPrice(_) => invalid("unitPrice", "Indica il prezzo unitario o l'importo"),
    }
}

/// Each counted transaction with the gain it realized (sells only).
pub type Replayed = Vec<(transactions::Model, Option<Realized>)>;

/// Replay a holding's transactions: final state plus the realized gain of each counted sell.
pub fn replay_holding(holding: &holdings::Model, txs: &[transactions::Model]) -> ApiResult<(PositionState, Replayed)> {
    let kind = holding_kind(holding)?;
    let counted = effective(txs);
    let lines = counted.iter().map(|t| line(t)).collect::<ApiResult<Vec<_>>>()?;
    let (state, realized) = position::replay(kind, &lines).map_err(position_error)?;
    Ok((state, counted.into_iter().cloned().zip(realized).collect()))
}

/// The holding's state after each counted transaction, in trade order: `(trade date, state)`. A holding without
/// transactions yields its row state on the day it was created (seeded rows have no history).
pub fn timeline(holding: &holdings::Model, txs: &[transactions::Model]) -> ApiResult<Vec<(NaiveDate, PositionState)>> {
    let kind = holding_kind(holding)?;
    let counted = effective(txs);
    if counted.is_empty() {
        let state = PositionState {
            quantity: holding.quantity.unwrap_or_default(),
            avg_price: holding.avg_price,
            balance: holding.balance.unwrap_or_default(),
            manual_value: holding.manual_value,
        };
        return Ok(vec![(holding.created_at.date_naive(), state)]);
    }
    let mut state = PositionState::default();
    let mut out = Vec::with_capacity(counted.len());
    for t in counted {
        state.apply(kind, &line(t)?).map_err(position_error)?;
        out.push((t.trade_date, state.clone()));
    }
    Ok(out)
}

async fn holding_transactions(db: &impl ConnectionTrait, holding_id: Uuid) -> ApiResult<Vec<transactions::Model>> {
    Ok(transactions::Entity::find().filter(transactions::Column::HoldingId.eq(holding_id)).all(db).await?)
}

fn active_tx(
    account_id: Uuid,
    holding_id: Uuid,
    created_by: Option<Uuid>,
    new: &NewTransaction,
    amount: Decimal,
) -> transactions::ActiveModel {
    transactions::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        holding_id: Set(holding_id),
        kind: Set(new.kind.as_str().into()),
        trade_date: Set(new.trade_date),
        quantity: Set(new.quantity),
        unit_price: Set(new.unit_price),
        amount: Set(amount),
        fees: Set(new.fees),
        taxes: Set(new.taxes),
        note: Set(new.note.clone()),
        source: Set(new.source.into()),
        external_id: Set(new.external_id.clone()),
        created_by: Set(created_by),
        created_at: Set(Utc::now().into()),
    }
}

/// Holdings written before they had transactions (seeded, or created with a starting state) get an opening
/// entry, so the replay starts from what the row says.
fn opening(holding: &holdings::Model, kind: HoldingKind) -> Option<NewTransaction> {
    let day = holding.created_at.date_naive();
    let mut tx = match kind {
        HoldingKind::Security => {
            let q = holding.quantity.filter(|q| *q > Decimal::ZERO)?;
            let price = holding.avg_price.unwrap_or_default();
            let mut tx = NewTransaction::new(TxKind::Buy, day);
            tx.quantity = Some(q);
            tx.unit_price = Some(price);
            tx.amount = Some(crate::domain::valuation::money(q * price));
            tx
        }
        HoldingKind::Cash | HoldingKind::Deposit => {
            let balance = holding.balance.filter(|b| !b.is_zero())?;
            let mut tx = NewTransaction::new(TxKind::ValueUpdate, day);
            tx.amount = Some(balance);
            tx
        }
        HoldingKind::Manual => {
            let mut tx = NewTransaction::new(TxKind::ValueUpdate, day);
            tx.amount = Some(holding.manual_value?);
            tx
        }
    };
    tx.note = Some("Saldo iniziale".into());
    Some(tx)
}

/// Write the replayed state back on the holding row.
async fn store_state(
    db: &DatabaseTransaction,
    holding: holdings::Model,
    kind: HoldingKind,
    state: PositionState,
) -> ApiResult<holdings::Model> {
    let mut am = holding.into_active_model();
    match kind {
        HoldingKind::Security => {
            am.quantity = Set(Some(state.quantity));
            am.avg_price = Set(state.avg_price);
        }
        HoldingKind::Cash | HoldingKind::Deposit => am.balance = Set(Some(state.balance)),
        HoldingKind::Manual => am.manual_value = Set(state.manual_value),
    }
    am.updated_at = Set(Utc::now().into());
    Ok(am.update(db).await?)
}

/// Record one transaction on a holding of `account_id` and recompute the holding, inside `db`'s transaction.
/// Fails with 409 when it would sell more than held or the holding is closed, 422 when the kind does not apply.
/// The caller must not commit on error.
pub async fn record(
    db: &DatabaseTransaction,
    account_id: Uuid,
    created_by: Option<Uuid>,
    holding_id: Uuid,
    new: NewTransaction,
) -> ApiResult<(transactions::Model, holdings::Model)> {
    let holding = holdings::Entity::find_by_id(holding_id)
        .filter(holdings::Column::AccountId.eq(account_id))
        .lock_exclusive()
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("holding"))?;
    if holding.closed_at.is_some() {
        return Err(ApiError::Conflict(HOLDING_CLOSED.into()));
    }
    let kind = holding_kind(&holding)?;
    let amount = match new.amount {
        Some(a) => a,
        None => match (new.quantity, new.unit_price) {
            (Some(q), Some(p)) => crate::domain::valuation::money(q * p),
            _ => return Err(invalid("amount", "Indica l'importo, oppure quantità e prezzo unitario")),
        },
    };

    let mut txs = holding_transactions(db, holding.id).await?;
    if txs.is_empty()
        && let Some(open) = opening(&holding, kind)
    {
        let amount = open.amount.unwrap_or_default();
        txs.push(active_tx(account_id, holding.id, created_by, &open, amount).insert(db).await?);
    }
    let inserted = active_tx(account_id, holding.id, created_by, &new, amount)
        .insert(db)
        .await
        .map_err(|e| constraint_conflict(e, "Questa operazione è già registrata sulla posizione"))?;
    txs.push(inserted.clone());

    let (state, _) = replay_holding(&holding, &txs)?;
    let holding = store_state(db, holding, kind, state).await?;
    Ok((inserted, holding))
}

/// Reverse a transaction of `account_id`: record the opposite entry and recompute the holding.
pub async fn reverse(
    db: &DatabaseTransaction,
    account_id: Uuid,
    created_by: Option<Uuid>,
    tx_id: Uuid,
    note: Option<String>,
) -> ApiResult<(transactions::Model, holdings::Model)> {
    let original = transactions::Entity::find_by_id(tx_id)
        .filter(transactions::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("transaction"))?;
    if reversal_target(&original).is_some() {
        return Err(ApiError::Conflict("Uno storno non si può stornare: registra di nuovo l'operazione".into()));
    }
    let tag = format!("{REVERSAL_PREFIX}{}", original.id);
    let already = transactions::Entity::find()
        .filter(transactions::Column::HoldingId.eq(original.holding_id))
        .filter(transactions::Column::ExternalId.eq(tag.clone()))
        .one(db)
        .await?;
    if already.is_some() {
        return Err(ApiError::Conflict("Il movimento è già stato stornato".into()));
    }
    let kind = line(&original)?.kind;
    let mut new = NewTransaction::new(kind.opposite(), Utc::now().date_naive());
    new.quantity = original.quantity;
    new.unit_price = original.unit_price;
    new.amount = Some(original.amount);
    new.fees = original.fees;
    new.taxes = original.taxes;
    new.note =
        Some(note.unwrap_or_else(|| format!("Storno dell'operazione del {}", original.trade_date.format("%d/%m/%Y"))));
    new.external_id = Some(tag);
    record(db, account_id, created_by, original.holding_id, new).await
}

/// Replace a cash balance or manual value through a `value_update` entry (history keeps every change).
pub async fn set_value(
    db: &DatabaseTransaction,
    account_id: Uuid,
    created_by: Option<Uuid>,
    holding_id: Uuid,
    value: Decimal,
) -> ApiResult<(transactions::Model, holdings::Model)> {
    let mut new = NewTransaction::new(TxKind::ValueUpdate, Utc::now().date_naive());
    new.amount = Some(value);
    new.note = Some("Valore aggiornato · manuale".into());
    record(db, account_id, created_by, holding_id, new).await
}

/// `reversed_by` for a set of transactions.
pub async fn reversals_of(db: &impl ConnectionTrait, account_id: Uuid, ids: &[Uuid]) -> ApiResult<HashMap<Uuid, Uuid>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let tags: Vec<String> = ids.iter().map(|id| format!("{REVERSAL_PREFIX}{id}")).collect();
    Ok(transactions::Entity::find()
        .filter(transactions::Column::AccountId.eq(account_id))
        .filter(transactions::Column::ExternalId.is_in(tags))
        .all(db)
        .await?
        .into_iter()
        .filter_map(|r| reversal_target(&r).map(|target| (target, r.id)))
        .collect())
}

/// DTOs with holding names and reversal links.
pub async fn to_dtos(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    rows: Vec<transactions::Model>,
) -> ApiResult<Vec<TransactionDto>> {
    let ids: Vec<Uuid> = rows.iter().map(|t| t.id).collect();
    let reversed = reversals_of(db, account_id, &ids).await?;
    let holding_ids: Vec<Uuid> = rows.iter().map(|t| t.holding_id).collect::<HashSet<_>>().into_iter().collect();
    let names: HashMap<Uuid, String> = if holding_ids.is_empty() {
        HashMap::new()
    } else {
        holdings::Entity::find()
            .filter(holdings::Column::Id.is_in(holding_ids))
            .all(db)
            .await?
            .into_iter()
            .map(|h| (h.id, h.name))
            .collect()
    };
    Ok(rows
        .into_iter()
        .map(|t| {
            let name = names.get(&t.holding_id).cloned();
            let by = reversed.get(&t.id).copied();
            TransactionDto::new(t, name, by)
        })
        .collect())
}

// ---------- handlers ----------

fn parse_cursor(s: &str) -> ApiResult<(NaiveDate, Uuid)> {
    let bad = || ApiError::BadRequest("Cursore di paginazione non valido".into());
    let (day, id) = s.split_once('_').ok_or_else(bad)?;
    Ok((NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| bad())?, id.parse().map_err(|_| bad())?))
}

/// The account's transactions, newest first, a page at a time.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/transactions",
    operation_id = "listPortfolioTransactions",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), ListQuery),
    responses(
        (status = 200, description = "Movimenti", body = TransactionPage),
        (status = 400, description = "Tipo di movimento o cursore non validi", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<TransactionPage>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let limit = q.limit.unwrap_or(DEFAULT_PAGE).clamp(1, MAX_PAGE);
    let mut select = transactions::Entity::find()
        .filter(transactions::Column::AccountId.eq(account_id))
        .order_by_desc(transactions::Column::TradeDate)
        .order_by_desc(transactions::Column::Id)
        .limit(limit + 1);
    if let Some(h) = q.holding {
        select = select.filter(transactions::Column::HoldingId.eq(h));
    }
    if let Some(kind) = q.kind.as_deref().filter(|k| !k.is_empty()) {
        if TxKind::parse(kind).is_none() {
            return Err(ApiError::BadRequest(format!("Tipo di movimento «{kind}» non valido")));
        }
        select = select.filter(transactions::Column::Kind.eq(kind));
    }
    if let Some(from) = q.from {
        select = select.filter(transactions::Column::TradeDate.gte(from));
    }
    if let Some(to) = q.to {
        select = select.filter(transactions::Column::TradeDate.lte(to));
    }
    if let Some(cursor) = q.before.as_deref().filter(|c| !c.is_empty()) {
        let (day, id) = parse_cursor(cursor)?;
        select =
            select.filter(Condition::any().add(transactions::Column::TradeDate.lt(day)).add(
                Condition::all().add(transactions::Column::TradeDate.eq(day)).add(transactions::Column::Id.lt(id)),
            ));
    }
    let mut rows = select.all(&state.db).await?;
    let next_cursor = if rows.len() as u64 > limit {
        rows.truncate(limit as usize);
        rows.last().map(|t| format!("{}_{}", t.trade_date.format("%Y-%m-%d"), t.id))
    } else {
        None
    };
    let items = to_dtos(&state.db, account_id, rows).await?;
    Ok(Json(TransactionPage { items, next_cursor }))
}

fn non_negative(field: &str, v: Option<Decimal>) -> ApiResult<()> {
    match v {
        Some(v) if v.is_sign_negative() && !v.is_zero() => Err(invalid(field, NOT_NEGATIVE)),
        _ => Ok(()),
    }
}

/// Record a transaction on a holding and update its quantity, average price, balance or value.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/transactions",
    operation_id = "createPortfolioTransaction",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateTransaction,
    responses(
        (status = 201, description = "Movimento registrato", body = RecordedDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o posizione non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Posizione chiusa, quote insufficienti o movimento già registrato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Campi non validi o incoerenti con il tipo di posizione", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateTransaction>,
) -> ApiResult<(StatusCode, Json<RecordedDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    one_of("kind", &req.kind, &TxKind::KEYS)?;
    let kind = TxKind::parse(&req.kind).ok_or_else(|| invalid("kind", UNKNOWN_KIND))?;
    if let Some(q) = req.quantity
        && q <= Decimal::ZERO
    {
        return Err(invalid("quantity", MUST_BE_POSITIVE));
    }
    non_negative("unitPrice", req.unit_price)?;
    non_negative("amount", req.amount)?;
    non_negative("fees", req.fees)?;
    non_negative("taxes", req.taxes)?;
    let today = Utc::now().date_naive();
    let trade_date = req.trade_date.unwrap_or(today);
    if trade_date > today {
        return Err(invalid("tradeDate", NOT_IN_FUTURE));
    }
    if req.external_id.as_deref().is_some_and(|e| e.starts_with(REVERSAL_PREFIX)) {
        return Err(invalid("externalId", "Il prefisso «reversal:» è riservato"));
    }
    // 404 before anything else if the holding is not this account's.
    find_holding(&state.db, account_id, req.holding_id).await?;

    let new = NewTransaction {
        kind,
        trade_date,
        quantity: req.quantity,
        unit_price: req.unit_price,
        amount: req.amount,
        fees: req.fees.unwrap_or_default(),
        taxes: req.taxes.unwrap_or_default(),
        note: req.note.map(|n| n.trim().to_owned()).filter(|n| !n.is_empty()),
        source: "manual",
        external_id: req.external_id,
    };
    let txn = state.db.begin().await?;
    let (tx, holding) = record(&txn, account_id, Some(ctx.person_id()), req.holding_id, new).await?;
    let dto = TransactionDto::new(tx, Some(holding.name.clone()), None);
    audit::Event::on(&ctx, "transaction.recorded", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(RecordedDto { transaction: dto, holding: (&holding).into() })))
}

/// Cancel a transaction with an opposite entry dated today; the body is optional.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/transactions/{id}/reverse",
    operation_id = "reversePortfolioTransaction",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Movimento da stornare"),
    ),
    request_body = Option<ReverseRequest>,
    responses(
        (status = 201, description = "Storno registrato", body = RecordedDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o movimento non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Movimento già stornato, storno di uno storno, posizione chiusa o quote insufficienti", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Nota troppo lunga", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn reverse_handler(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    body: Option<Json<ReverseRequest>>,
) -> ApiResult<(StatusCode, Json<RecordedDto>)> {
    let req = body.map(|Json(b)| b).unwrap_or_default();
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let txn = state.db.begin().await?;
    let (tx, holding) = reverse(&txn, account_id, Some(ctx.person_id()), id, req.note).await?;
    let dto = TransactionDto::new(tx, Some(holding.name.clone()), None);
    audit::Event::on(&ctx, "transaction.reversed", Some(id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(RecordedDto { transaction: dto, holding: (&holding).into() })))
}
