//! "Piano del mese" (4.4): the active plan's items frozen for one month, checked off one by one.
//!
//! Marking an item done (D2 "versare = registrare", D6) can record the operation on a holding (`holdingId`, with
//! `recordTransaction` defaulting to true) through [`transactions::record`], and credits the goals funded by the
//! item's plan item ([`credits`]); both happen in the same DB transaction. Moving the item away from `done`
//! reverses the transaction and takes the goal credits back.

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch, post},
};
use chrono::{DateTime, Datelike, FixedOffset, NaiveDate, Utc};
use entity::{asset_categories, holdings, monthly_run_items, monthly_runs, plan_versions};
use rust_decimal::{Decimal, RoundingStrategy};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseTransaction, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, QuerySelect, Set, TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use super::{ITEM_KINDS, active_plan, invalid, load_items, promote_due, resolved_amount};
use crate::{
    audit,
    auth::AuthUser,
    authz::{self, AccountCtx, Permission},
    domain::{month, position::TxKind, valuation::money},
    error::{ApiError, ApiResult},
    routes::{
        catalog::quotes_for,
        goals::credits,
        portfolio::transactions::{self, NewTransaction},
    },
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/monthly-runs", get(list))
        .route("/accounts/{account_id}/monthly-runs/current", get(current))
        .route("/accounts/{account_id}/monthly-runs/{run}", get(by_key))
        .route("/accounts/{account_id}/monthly-runs/{run}/items", post(add_item))
        .route("/accounts/{account_id}/monthly-runs/{run}/items/{item_id}", patch(update_item))
        .route("/accounts/{account_id}/monthly-runs/{run}/skip-remaining", post(skip_remaining))
        .route("/accounts/{account_id}/monthly-runs/{run}/close", post(close))
}

const ITEM_STATES: &[&str] = &["todo", "done", "paused", "skipped"];
/// Decimals stored for `transactions.quantity` (`numeric(24, 8)`).
const QUANTITY_DP: u32 = 8;

// ---------- DTOs ----------

/// One item of the month: a plan item frozen when the month was opened, a one-off or a rebalance move.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MonthlyRunItem)]
pub struct RunItemDto {
    pub id: Uuid,
    pub plan_item_id: Option<Uuid>,
    pub label: String,
    /// The plan item kinds, or `rebalance`.
    #[schema(example = "investment")]
    pub kind: String,
    pub category_id: Option<Uuid>,
    /// Frozen when the month was opened. Sells from a rebalance are negative.
    pub amount: Decimal,
    pub due_day: Option<i32>,
    /// `todo`, `done`, `paused`, `skipped`.
    #[schema(example = "todo")]
    pub state: String,
    /// `plan`, `manual`, `rebalance`.
    #[schema(example = "plan")]
    pub source: String,
    /// The transaction recorded when the item was marked done on a holding.
    pub transaction_id: Option<Uuid>,
    /// The holding the item was recorded on.
    pub holding_id: Option<Uuid>,
    /// The goal credited when the item was done, when it funds exactly one.
    pub goal_id: Option<Uuid>,
    pub done_at: Option<DateTime<FixedOffset>>,
    pub sort: i32,
}

impl From<monthly_run_items::Model> for RunItemDto {
    fn from(i: monthly_run_items::Model) -> Self {
        Self {
            id: i.id,
            plan_item_id: i.plan_item_id,
            label: i.label,
            kind: i.kind,
            category_id: i.category_id,
            amount: i.amount,
            due_day: i.due_day,
            state: i.state,
            source: i.source,
            transaction_id: i.transaction_id,
            holding_id: i.holding_id,
            goal_id: i.goal_id,
            done_at: i.done_at,
            sort: i.sort,
        }
    }
}

#[derive(Debug, Serialize, PartialEq, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MonthlyRunProgress)]
pub struct Progress {
    /// Σ amounts of the items that are neither skipped nor paused: what is still meant to be done this month.
    pub planned: Decimal,
    pub done: Decimal,
    pub remaining: Decimal,
    /// Σ amounts of the skipped items: money of the plan that this month will not invest.
    pub skipped: Decimal,
    /// Σ amounts of the paused items: on hold, not planned for this month unless they are resumed.
    pub paused: Decimal,
    /// `round(done / planned × 100)`, clamped to 0–100. Skipped and paused items are left out, so a month can be at
    /// 100% and still not `completed`.
    pub pct: Decimal,
    pub items_done: usize,
    /// Items that are neither skipped nor paused.
    pub items_total: usize,
    /// The whole plan of the month was carried out: every item is done, none was skipped or paused. The single
    /// definition of a "completed month" (monthly plan, statistics, agent).
    pub completed: bool,
    /// The month is over (or closed) and not `completed`: "sotto il piano".
    pub under_plan: bool,
    /// Days left in the month (0 for past months).
    pub days_left: u32,
}

/// "Piano del mese": one month of the active plan, with its items and progress.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MonthlyRun)]
pub struct RunDto {
    pub id: Uuid,
    /// `YYYY-MM`.
    #[schema(example = "2026-12")]
    pub month: String,
    /// `open` or `closed`.
    #[schema(example = "open")]
    pub status: String,
    pub plan_version_id: Uuid,
    pub plan_name: String,
    pub plan_number: i32,
    pub total_amount: Decimal,
    pub created_at: DateTime<FixedOffset>,
    pub progress: Progress,
    pub items: Vec<RunItemDto>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = MonthlyRunSummary)]
pub struct RunSummaryDto {
    pub id: Uuid,
    /// `YYYY-MM`.
    #[schema(example = "2026-12")]
    pub month: String,
    /// `open` or `closed`.
    pub status: String,
    pub plan_version_id: Uuid,
    pub total_amount: Decimal,
    pub progress: Progress,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateMonthlyRunItem)]
pub struct UpdateItem {
    /// `todo`, `done`, `paused`, `skipped`.
    #[schema(example = "done")]
    pub state: String,
    /// A holding of the account to record the operation on when the item is marked done.
    pub holding_id: Option<Uuid>,
    /// Record the transaction on `holdingId` (default `true` when a holding is given).
    pub record_transaction: Option<bool>,
}

/// A one-off item for this month only.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = NewMonthlyRunItem)]
pub struct NewItem {
    #[validate(length(min = 1, max = 120))]
    #[schema(min_length = 1, max_length = 120)]
    pub label: String,
    /// `spending`, `savings`, `investment`, `trading`.
    #[schema(example = "savings")]
    pub kind: String,
    pub category_id: Option<Uuid>,
    /// EUR, greater than 0.
    pub amount: Decimal,
    #[validate(range(min = 1, max = 31))]
    #[schema(minimum = 1, maximum = 31)]
    pub due_day: Option<i32>,
}

// ---------- handlers ----------

/// The last 12 runs, newest first (4.4 "Ultimi 12 mesi").
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/monthly-runs",
    operation_id = "listMonthlyRuns",
    tag = "plans",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Ultimi 12 mesi, dal più recente", body = Vec<RunSummaryDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<RunSummaryDto>>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let runs = monthly_runs::Entity::find()
        .filter(monthly_runs::Column::AccountId.eq(account_id))
        .order_by_desc(monthly_runs::Column::Month)
        .limit(12)
        .all(&state.db)
        .await?;
    let mut out = Vec::with_capacity(runs.len());
    for run in runs {
        let items = run_items(&state.db, run.id).await?;
        let progress = run_progress(&items, &run);
        out.push(RunSummaryDto {
            id: run.id,
            month: run.month.format("%Y-%m").to_string(),
            status: run.status,
            plan_version_id: run.plan_version_id,
            total_amount: run.total_amount,
            progress,
        });
    }
    Ok(Json(out))
}

/// The current month's run, opened from the active plan on first access (amounts are frozen then).
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/monthly-runs/current",
    operation_id = "getCurrentMonthlyRun",
    tag = "plans",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    responses(
        (status = 200, description = "Piano del mese corrente", body = RunDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante, o mese da aprire su un conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il conto non ha un piano attivo", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn current(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<RunDto>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let run = match find_month(&state.db, account_id, month::current()).await? {
        Some(run) => run,
        None => {
            ctx.require_writable()?;
            open_current(&state, account_id).await?
        }
    };
    Ok(Json(build(&state.db, run).await?))
}

/// One run, by month (`YYYY-MM`) or by id.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/monthly-runs/{run}",
    operation_id = "getMonthlyRun",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("run" = String, Path, description = "Mese `YYYY-MM` oppure id del piano del mese", example = "2026-12"),
    ),
    responses(
        (status = 200, description = "Piano del mese", body = RunDto),
        (status = 400, description = "Mese non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o mese non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn by_key(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, key)): Path<(Uuid, String)>,
) -> ApiResult<Json<RunDto>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    let run = resolve(&state.db, account_id, &key).await?;
    Ok(Json(build(&state.db, run).await?))
}

/// Change an item's state. Marking it `done` can record the operation on a holding and credits the goals it funds;
/// moving it away from `done` reverses both.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/monthly-runs/{run}/items/{item_id}",
    operation_id = "updateMonthlyRunItem",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("run" = String, Path, description = "Mese `YYYY-MM` oppure id del piano del mese", example = "2026-12"),
        ("item_id" = Uuid, Path, description = "Voce del mese"),
    ),
    request_body = UpdateItem,
    responses(
        (status = 200, description = "Voce aggiornata; il piano del mese aggiornato", body = RunDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto, mese o voce non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Mese chiuso, voce registrata su un'altra posizione o strumento senza prezzo", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Stato o posizione non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update_item(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, key, item_id)): Path<(Uuid, String, Uuid)>,
    Json(req): Json<UpdateItem>,
) -> ApiResult<Json<RunDto>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    if !ITEM_STATES.contains(&req.state.as_str()) {
        return Err(invalid("state", "one_of", format!("Stato sconosciuto: «{}»", req.state)));
    }
    let record = req.record_transaction.unwrap_or(req.holding_id.is_some());
    if record && req.holding_id.is_none() {
        return Err(invalid("holdingId", "required", "Scegli la posizione su cui registrare l'operazione"));
    }
    let holding = match req.holding_id {
        Some(id) => Some(
            holdings::Entity::find_by_id(id)
                .filter(holdings::Column::AccountId.eq(account_id))
                .one(&state.db)
                .await?
                .ok_or_else(|| invalid("holdingId", "unknown_holding", "La posizione non appartiene a questo conto"))?,
        ),
        None => None,
    };
    let run = resolve(&state.db, account_id, &key).await?;
    require_open(&run)?;

    let txn = state.db.begin().await?;
    // Lock the item so a double click cannot record twice.
    let item = monthly_run_items::Entity::find_by_id(item_id)
        .filter(monthly_run_items::Column::RunId.eq(run.id))
        .lock_exclusive()
        .one(&txn)
        .await?
        .ok_or(ApiError::NotFound("monthly run item"))?;
    let before = json!({ "state": item.state, "transactionId": item.transaction_id, "holdingId": item.holding_id });
    let (was_done, will_done) = (item.state == "done", req.state == "done");
    let mut transaction_id = item.transaction_id;
    let mut holding_id = item.holding_id;
    let mut goal_id = item.goal_id;
    let mut done_at = item.done_at;

    if was_done && !will_done {
        // Un-doing takes back what "done" recorded: the transaction and the goal credits.
        if let Some(tx_id) = transaction_id.take() {
            unrecord(&txn, &ctx, tx_id).await?;
            holding_id = None;
        }
        credits::uncredit_run_item(&txn, &ctx, item.id).await?;
        goal_id = None;
        done_at = None;
    }
    if let Some(h) = &holding {
        if transaction_id.is_some() && holding_id != Some(h.id) {
            return Err(ApiError::Conflict(
                "La voce è già registrata su un'altra posizione: annulla prima quella registrazione".into(),
            ));
        }
        holding_id = Some(h.id);
    }
    if will_done {
        if !was_done {
            done_at = Some(Utc::now().into());
        }
        if let (Some(h), true, None) = (&holding, record, transaction_id) {
            transaction_id = Some(record_item(&txn, &ctx, &item, h, run.month).await?);
        }
        let credited = credits::credit_run_item(&txn, &ctx, &item, run.month).await?;
        goal_id = match credited.as_slice() {
            [only] => Some(*only),
            _ => None,
        };
    }

    let mut am = item.into_active_model();
    am.done_at = Set(done_at);
    am.state = Set(req.state.clone());
    am.transaction_id = Set(transaction_id);
    am.holding_id = Set(holding_id);
    am.goal_id = Set(goal_id);
    let item = am.update(&txn).await?;
    audit::Event::on(&ctx, "monthly_run.item_updated", Some(item.id))
        .before(before)
        .after(json!({
            "state": item.state, "label": item.label, "month": run.month,
            "transactionId": item.transaction_id, "holdingId": item.holding_id, "goalId": item.goal_id
        }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(build(&state.db, run).await?))
}

/// Record a done item on a holding (D2: the app records, it never moves money). Securities: `pac` for a plan item
/// with a PAC day, else `buy`, with quantity = amount / latest quote (409 without a quote); cash, deposit and manual
/// holdings: `deposit`. Negative amounts (sells from a rebalance) record a `sell` / `withdrawal`.
async fn record_item(
    txn: &DatabaseTransaction,
    ctx: &AccountCtx,
    item: &monthly_run_items::Model,
    holding: &holdings::Model,
    run_month: NaiveDate,
) -> ApiResult<Uuid> {
    let amount = money(item.amount.abs());
    if amount.is_zero() {
        return Err(invalid("amount", "zero", "Una voce da 0 € non registra nulla"));
    }
    let outflow = item.amount < Decimal::ZERO;
    let today = Utc::now().date_naive();
    let mut new = if holding.kind == "security" {
        let instrument_id = holding
            .instrument_id
            .ok_or_else(|| invalid("holdingId", "no_instrument", "Questa posizione non ha uno strumento collegato"))?;
        let price = quotes_for(txn, vec![instrument_id])
            .await?
            .get(&instrument_id)
            .map(|q| q.price)
            .filter(|p| *p > Decimal::ZERO)
            .ok_or_else(|| {
                ApiError::Conflict("Non c'è un prezzo per questo strumento: registra l'acquisto a mano".into())
            })?;
        let quantity = (amount / price).round_dp_with_strategy(QUANTITY_DP, RoundingStrategy::MidpointAwayFromZero);
        if quantity.is_zero() {
            return Err(ApiError::Conflict("Importo troppo piccolo anche per una frazione di quota".into()));
        }
        let kind = if outflow {
            TxKind::Sell
        } else if item.source == "plan" && item.due_day.is_some() {
            TxKind::Pac
        } else {
            TxKind::Buy
        };
        let mut t = NewTransaction::new(kind, today);
        t.quantity = Some(quantity);
        t.unit_price = Some(price);
        t
    } else {
        NewTransaction::new(if outflow { TxKind::Withdrawal } else { TxKind::Deposit }, today)
    };
    new.amount = Some(amount);
    new.note = Some(format!("Piano del mese {} · {}", run_month.format("%m/%Y"), item.label));
    new.source = "plan";
    let (tx, holding) = transactions::record(txn, ctx.account_id(), Some(ctx.person_id()), holding.id, new).await?;
    let dto = transactions::TransactionDto::new(tx, Some(holding.name), None);
    audit::Event::on(ctx, "transaction.recorded", Some(dto.id)).after(&dto).record(txn).await?;
    Ok(dto.id)
}

/// Reverse the transaction a done item recorded, unless someone already reversed it by hand.
async fn unrecord(txn: &DatabaseTransaction, ctx: &AccountCtx, tx_id: Uuid) -> ApiResult<()> {
    if transactions::reversals_of(txn, ctx.account_id(), &[tx_id]).await?.contains_key(&tx_id) {
        return Ok(());
    }
    let exists = entity::transactions::Entity::find_by_id(tx_id)
        .filter(entity::transactions::Column::AccountId.eq(ctx.account_id()))
        .one(txn)
        .await?
        .is_some();
    if !exists {
        return Ok(());
    }
    let note = Some("Storno: voce del piano del mese non più fatta".to_owned());
    let (tx, holding) = transactions::reverse(txn, ctx.account_id(), Some(ctx.person_id()), tx_id, note).await?;
    let dto = transactions::TransactionDto::new(tx, Some(holding.name), None);
    audit::Event::on(ctx, "transaction.reversed", Some(tx_id)).after(&dto).record(txn).await?;
    Ok(())
}

/// A one-off item for this month only (not part of the plan).
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/monthly-runs/{run}/items",
    operation_id = "addMonthlyRunItem",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("run" = String, Path, description = "Mese `YYYY-MM` oppure id del piano del mese", example = "2026-12"),
    ),
    request_body = NewItem,
    responses(
        (status = 201, description = "Voce aggiunta; il piano del mese aggiornato", body = RunDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o mese non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il mese è chiuso", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Dati non validi", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn add_item(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, key)): Path<(Uuid, String)>,
    Json(req): Json<NewItem>,
) -> ApiResult<(StatusCode, Json<RunDto>)> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    req.validate()?;
    if !ITEM_KINDS.contains(&req.kind.as_str()) {
        return Err(invalid("kind", "one_of", format!("Tipo di voce sconosciuto: «{}»", req.kind)));
    }
    if req.amount <= Decimal::ZERO || req.amount > Decimal::from(1_000_000_000) {
        return Err(invalid("amount", "range", "L'importo deve essere positivo"));
    }
    if let Some(category_id) = req.category_id {
        check_category(&state.db, account_id, category_id).await?;
    }
    let run = resolve(&state.db, account_id, &key).await?;
    require_open(&run)?;

    let txn = state.db.begin().await?;
    let sort = next_sort(&txn, run.id).await?;
    let item = monthly_run_items::ActiveModel {
        id: Set(Uuid::now_v7()),
        run_id: Set(run.id),
        plan_item_id: Set(None),
        label: Set(req.label.trim().to_owned()),
        kind: Set(req.kind),
        category_id: Set(req.category_id),
        amount: Set(money(req.amount)),
        due_day: Set(req.due_day),
        state: Set("todo".into()),
        source: Set("manual".into()),
        transaction_id: Set(None),
        done_at: Set(None),
        sort: Set(sort),
        ..Default::default()
    }
    .insert(&txn)
    .await?;
    let run = refresh_total(&txn, run).await?;
    audit::Event::on(&ctx, "monthly_run.item_added", Some(item.id)).after(RunItemDto::from(item)).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(build(&state.db, run).await?)))
}

/// "Salta il resto del mese": every item that is not done (`todo` or `paused`) becomes `skipped`, in one transaction.
/// Skipped items never carry a transaction or a goal credit, so undoing is a plain
/// `PATCH …/items/{id}` back to each item's previous state (`todo` or `paused`).
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/monthly-runs/{run}/skip-remaining",
    operation_id = "skipRemainingMonthlyRunItems",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("run" = String, Path, description = "Mese `YYYY-MM` oppure id del piano del mese", example = "2026-12"),
    ),
    responses(
        (status = 200, description = "Voci non fatte saltate; il piano del mese aggiornato", body = RunDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o mese non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il mese è chiuso", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn skip_remaining(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, key)): Path<(Uuid, String)>,
) -> ApiResult<Json<RunDto>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    let run = resolve(&state.db, account_id, &key).await?;
    require_open(&run)?;

    let txn = state.db.begin().await?;
    // Lock the items so a concurrent tick cannot mark one done while it is being skipped.
    let pending = monthly_run_items::Entity::find()
        .filter(monthly_run_items::Column::RunId.eq(run.id))
        .filter(monthly_run_items::Column::State.is_in(["todo", "paused"]))
        .order_by_asc(monthly_run_items::Column::Sort)
        .lock_exclusive()
        .all(&txn)
        .await?;
    if !pending.is_empty() {
        let before: Vec<_> = pending.iter().map(|i| json!({ "id": i.id, "state": i.state })).collect();
        let ids: Vec<Uuid> = pending.iter().map(|i| i.id).collect();
        let skipped: Decimal = pending.iter().map(|i| i.amount).sum();
        monthly_run_items::Entity::update_many()
            .col_expr(monthly_run_items::Column::State, Expr::value("skipped"))
            .filter(monthly_run_items::Column::Id.is_in(ids.clone()))
            .exec(&txn)
            .await?;
        audit::Event::on(&ctx, "monthly_run.items_skipped", Some(run.id))
            .before(json!({ "items": before }))
            .after(json!({ "month": run.month, "itemIds": ids, "skipped": skipped }))
            .record(&txn)
            .await?;
    }
    txn.commit().await?;
    Ok(Json(build(&state.db, run).await?))
}

/// Close the month: it becomes read-only.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/monthly-runs/{run}/close",
    operation_id = "closeMonthlyRun",
    tag = "plans",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("run" = String, Path, description = "Mese `YYYY-MM` oppure id del piano del mese", example = "2026-12"),
    ),
    responses(
        (status = 200, description = "Mese chiuso", body = RunDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o mese non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il mese è già chiuso", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn close(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, key)): Path<(Uuid, String)>,
) -> ApiResult<Json<RunDto>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require_writable()?;
    let run = resolve(&state.db, account_id, &key).await?;
    require_open(&run)?;
    let txn = state.db.begin().await?;
    let mut am = run.into_active_model();
    am.status = Set("closed".into());
    let run = am.update(&txn).await?;
    let items = run_items(&txn, run.id).await?;
    let p = run_progress(&items, &run);
    audit::Event::on(&ctx, "monthly_run.closed", Some(run.id))
        .after(json!({ "month": run.month, "planned": p.planned, "done": p.done, "completed": p.completed }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(build(&state.db, run).await?))
}

// ---------- helpers ----------

pub(super) fn require_open(run: &monthly_runs::Model) -> ApiResult<()> {
    if run.status == "open" {
        Ok(())
    } else {
        Err(ApiError::Conflict("Il piano del mese è chiuso: si può solo consultare".into()))
    }
}

async fn find_month(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    month: NaiveDate,
) -> ApiResult<Option<monthly_runs::Model>> {
    Ok(monthly_runs::Entity::find()
        .filter(monthly_runs::Column::AccountId.eq(account_id))
        .filter(monthly_runs::Column::Month.eq(month))
        .one(db)
        .await?)
}

async fn resolve(db: &impl ConnectionTrait, account_id: Uuid, key: &str) -> ApiResult<monthly_runs::Model> {
    let found = match Uuid::parse_str(key) {
        Ok(id) => {
            monthly_runs::Entity::find_by_id(id).filter(monthly_runs::Column::AccountId.eq(account_id)).one(db).await?
        }
        Err(_) => find_month(db, account_id, month::parse(key)?).await?,
    };
    found.ok_or(ApiError::NotFound("monthly run"))
}

/// Get or create the current month's run from the active plan.
pub(super) async fn open_current(state: &AppState, account_id: Uuid) -> ApiResult<monthly_runs::Model> {
    let this_month = month::current();
    promote_due(state, account_id).await?;
    if let Some(run) = find_month(&state.db, account_id, this_month).await? {
        return Ok(run);
    }
    let plan: plan_versions::Model =
        active_plan(&state.db, account_id).await?.ok_or_else(|| ApiError::Conflict(super::NO_ACTIVE_PLAN.into()))?;
    let items = load_items(&state.db, plan.id).await?;

    let txn = state.db.begin().await?;
    let total: Decimal = items.iter().map(|i| resolved_amount(i.pct, i.amount, plan.monthly_amount)).sum();
    let inserted = monthly_runs::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        plan_version_id: Set(plan.id),
        month: Set(this_month),
        status: Set("open".into()),
        total_amount: Set(total),
        created_at: Set(Utc::now().into()),
    }
    .insert(&txn)
    .await;
    let run = match inserted {
        Ok(run) => run,
        Err(e) => {
            // Another request opened the month concurrently (unique account + month).
            txn.rollback().await?;
            return find_month(&state.db, account_id, this_month).await?.ok_or(ApiError::Database(e));
        }
    };
    for (sort, item) in items.iter().enumerate() {
        monthly_run_items::ActiveModel {
            id: Set(Uuid::now_v7()),
            run_id: Set(run.id),
            plan_item_id: Set(Some(item.id)),
            label: Set(item.label.clone()),
            kind: Set(item.kind.clone()),
            category_id: Set(item.category_id),
            amount: Set(resolved_amount(item.pct, item.amount, plan.monthly_amount)),
            due_day: Set(item.pac_day),
            state: Set("todo".into()),
            source: Set("plan".into()),
            transaction_id: Set(None),
            done_at: Set(None),
            sort: Set(sort as i32),
            ..Default::default()
        }
        .insert(&txn)
        .await?;
    }
    txn.commit().await?;
    Ok(run)
}

pub(super) async fn run_items(db: &impl ConnectionTrait, run_id: Uuid) -> ApiResult<Vec<monthly_run_items::Model>> {
    Ok(monthly_run_items::Entity::find()
        .filter(monthly_run_items::Column::RunId.eq(run_id))
        .order_by_asc(monthly_run_items::Column::Sort)
        .order_by_asc(monthly_run_items::Column::Id)
        .all(db)
        .await?)
}

pub(super) async fn next_sort(db: &impl ConnectionTrait, run_id: Uuid) -> ApiResult<i32> {
    Ok(monthly_run_items::Entity::find()
        .filter(monthly_run_items::Column::RunId.eq(run_id))
        .order_by_desc(monthly_run_items::Column::Sort)
        .one(db)
        .await?
        .map_or(0, |i| i.sort + 1))
}

/// `total_amount` = Σ item amounts.
pub(super) async fn refresh_total(
    db: &impl ConnectionTrait,
    run: monthly_runs::Model,
) -> ApiResult<monthly_runs::Model> {
    let total: Decimal = run_items(db, run.id).await?.iter().map(|i| i.amount).sum();
    let mut am = run.into_active_model();
    am.total_amount = Set(total);
    Ok(am.update(db).await?)
}

pub(super) async fn check_category(db: &impl ConnectionTrait, account_id: Uuid, category_id: Uuid) -> ApiResult<()> {
    asset_categories::Entity::find_by_id(category_id)
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .map(|_| ())
        .ok_or_else(|| invalid("categoryId", "unknown_category", "La categoria non appartiene al conto"))
}

fn days_in_month(m: NaiveDate) -> u32 {
    month::add(m, 1).pred_opt().map_or(30, |d| d.day())
}

/// Progress of a stored run, as of today.
pub fn run_progress(items: &[monthly_run_items::Model], run: &monthly_runs::Model) -> Progress {
    progress(items, run.month, Utc::now().date_naive(), run.status == "closed")
}

/// Progress of a month. `closed` is the run's status: a closed run is over even when its month is not.
pub fn progress(items: &[monthly_run_items::Model], run_month: NaiveDate, today: NaiveDate, closed: bool) -> Progress {
    let counted: Vec<_> = items.iter().filter(|i| i.state != "skipped" && i.state != "paused").collect();
    let sum_of = |state: &str| -> Decimal { items.iter().filter(|i| i.state == state).map(|i| i.amount).sum() };
    let (skipped, paused) = (sum_of("skipped"), sum_of("paused"));
    let planned: Decimal = counted.iter().map(|i| i.amount).sum();
    let done: Decimal = counted.iter().filter(|i| i.state == "done").map(|i| i.amount).sum();
    let pct = if planned > Decimal::ZERO {
        (done / planned * Decimal::ONE_HUNDRED).round().clamp(Decimal::ZERO, Decimal::ONE_HUNDRED)
    } else {
        Decimal::ZERO
    };
    let items_done = counted.iter().filter(|i| i.state == "done").count();
    let this_month = month::start_of(today);
    let days_left = if run_month < this_month {
        0
    } else if run_month == this_month {
        days_in_month(run_month) - today.day()
    } else {
        days_in_month(run_month)
    };
    let completed = !items.is_empty() && items.iter().all(|i| i.state == "done");
    Progress {
        planned,
        done,
        remaining: planned - done,
        skipped,
        paused,
        pct,
        items_done,
        items_total: counted.len(),
        completed,
        under_plan: (closed || run_month < this_month) && !completed,
        days_left,
    }
}

pub(super) async fn build(db: &impl ConnectionTrait, run: monthly_runs::Model) -> ApiResult<RunDto> {
    let items = run_items(db, run.id).await?;
    let plan = plan_versions::Entity::find_by_id(run.plan_version_id).one(db).await?;
    let progress = run_progress(&items, &run);
    Ok(RunDto {
        id: run.id,
        month: run.month.format("%Y-%m").to_string(),
        status: run.status,
        plan_version_id: run.plan_version_id,
        plan_name: plan.as_ref().map(|p| p.name.clone()).unwrap_or_default(),
        plan_number: plan.as_ref().map_or(0, |p| p.number),
        total_amount: run.total_amount,
        created_at: run.created_at,
        progress,
        items: items.into_iter().map(Into::into).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    fn item(amount: Decimal, state: &str) -> monthly_run_items::Model {
        monthly_run_items::Model {
            id: Uuid::now_v7(),
            run_id: Uuid::nil(),
            plan_item_id: None,
            label: "x".into(),
            kind: "investment".into(),
            category_id: None,
            amount,
            due_day: None,
            state: state.into(),
            source: "plan".into(),
            transaction_id: None,
            done_at: None,
            sort: 0,
            holding_id: None,
            goal_id: None,
        }
    }

    #[test]
    fn progress_counts_done_against_planned() {
        let d = |y, m, day| NaiveDate::from_ymd_opt(y, m, day).unwrap();
        let items =
            [item(dec!(440), "done"), item(dec!(460), "done"), item(dec!(80), "todo"), item(dec!(20), "paused")];
        let p = progress(&items, d(2026, 12, 1), d(2026, 12, 7), false);
        // The paused item is on hold: not planned for the month.
        assert_eq!(p.planned, dec!(980));
        assert_eq!(p.paused, dec!(20));
        assert_eq!(p.done, dec!(900));
        assert_eq!(p.remaining, dec!(80));
        assert_eq!(p.pct, dec!(92));
        assert_eq!(p.items_done, 2);
        assert_eq!(p.items_total, 3);
        assert_eq!(p.days_left, 24);
        assert!(!p.completed);
        assert!(!p.under_plan, "the month is still running");
        assert!(progress(&items, d(2026, 12, 1), d(2026, 12, 7), true).under_plan, "closed early");

        // A skipped item: everything left is done (100%), but the plan was not carried out in full.
        let skipped = [item(dec!(100), "done"), item(dec!(50), "skipped")];
        let p = progress(&skipped, d(2026, 11, 1), d(2026, 12, 7), true);
        assert_eq!(p.pct, dec!(100));
        assert_eq!(p.skipped, dec!(50));
        assert!(!p.completed);
        assert!(p.under_plan);
        assert_eq!(p.days_left, 0);

        // A paused item: 100% of what is planned, but the month is not completed either.
        let paused = [item(dec!(100), "done"), item(dec!(20), "paused")];
        let p = progress(&paused, d(2026, 11, 1), d(2026, 12, 7), true);
        assert_eq!((p.planned, p.pct, p.paused, p.skipped), (dec!(100), dec!(100), dec!(20), dec!(0)));
        assert!(!p.completed);
        assert!(p.under_plan);

        let all_done = [item(dec!(100), "done"), item(dec!(50), "done")];
        let p = progress(&all_done, d(2026, 11, 1), d(2026, 12, 7), true);
        assert!(p.completed);
        assert!(!p.under_plan);
    }
}
