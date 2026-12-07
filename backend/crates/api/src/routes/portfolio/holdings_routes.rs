//! Holdings: what the account owns, where, how much and at what average price.
//!
//! Securities change only through transactions; `POST /holdings` with a starting quantity records an opening buy,
//! and a cash balance or manual value set on create or `PATCH` is recorded as a `value_update`. `DELETE` closes the
//! holding (`closed_at`) and keeps its history for taxes.

use std::collections::HashMap;

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, FixedOffset, NaiveDate, Utc};
use entity::{asset_categories, connections, holdings, instruments, platforms, quotes, transactions};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect,
    Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;
use validator::Validate;

use super::{
    Access, HOLDING_CLOSED, NOT_IN_FUTURE, NOT_NEGATIVE, REQUIRED, UNKNOWN_KIND, ctx, double_option, find_holding,
    find_instrument, find_platform, invalid, one_of,
    transactions::{self as tx, NewTransaction, TransactionDto},
};
use crate::{
    audit,
    auth::AuthUser,
    domain::{
        category,
        position::{HoldingKind, TxKind},
        valuation::{holding_cost, holding_value, money, pct, share_pct},
    },
    error::{ApiError, ApiResult},
    routes::catalog::{PlatformDto, quotes_for},
    state::AppState,
};

const RECENT_TRANSACTIONS: u64 = 20;
const ONLY_CASH_HAS_BALANCE: &str = "Solo conti correnti e depositi hanno un saldo";
const ONLY_MANUAL_HAS_VALUE: &str = "Solo i beni inseriti a mano hanno un valore manuale";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/holdings", get(list).post(create))
        .route("/accounts/{account_id}/holdings/{id}", get(detail).patch(update).delete(close))
}

// ---------- DTOs ----------

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = HoldingCategoryRef)]
pub struct CategoryRef {
    pub id: Uuid,
    #[schema(example = "etf-core")]
    pub key: String,
    pub label: String,
    pub color: String,
    /// See `AssetCategory.role`.
    #[schema(example = "equity")]
    pub role: String,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = HoldingInstrumentRef)]
pub struct InstrumentRef {
    pub id: Uuid,
    pub name: String,
    #[schema(example = "VWCE")]
    pub ticker: String,
    pub isin: Option<String>,
    /// `etf`, `etc`, `stock`, `crypto`, `bond`, `fund`, `cash`.
    pub kind: String,
    pub ter_pct: Option<Decimal>,
    /// `standard`, `government_bond`, `crypto`.
    pub tax_regime: String,
}

/// What the account owns: a security, a cash or deposit account, or a manually valued asset.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Holding)]
pub struct HoldingDto {
    pub id: Uuid,
    #[schema(example = "Vanguard FTSE All-World")]
    pub name: String,
    /// `security`, `cash`, `deposit`, `manual`.
    #[schema(example = "security")]
    pub kind: String,
    /// Where a manual asset is kept; empty when not set.
    pub location: String,
    pub category_id: Uuid,
    pub category: Option<CategoryRef>,
    pub platform: Option<PlatformDto>,
    pub connection_id: Option<Uuid>,
    pub instrument: Option<InstrumentRef>,
    pub quantity: Option<Decimal>,
    pub avg_price: Option<Decimal>,
    /// Latest quote; `null` without one (the value then uses the average price).
    pub price: Option<Decimal>,
    pub change_pct_day: Option<Decimal>,
    pub price_as_of: Option<DateTime<FixedOffset>>,
    pub value: Decimal,
    /// Cost basis (securities only).
    pub cost: Option<Decimal>,
    pub gain: Option<Decimal>,
    pub gain_pct: Option<Decimal>,
    /// Share of the account's open holdings, percent.
    pub weight_pct: Decimal,
    pub balance: Option<Decimal>,
    pub manual_value: Option<Decimal>,
    pub interest_rate: Option<Decimal>,
    pub closed_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
}

/// A holding with its latest transactions (newest first).
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = HoldingDetail)]
pub struct HoldingDetailDto {
    #[serde(flatten)]
    pub holding: HoldingDto,
    pub recent_transactions: Vec<TransactionDto>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Category id or key.
    #[param(example = "etf-core")]
    pub category: Option<String>,
    /// Platform id.
    pub platform: Option<Uuid>,
}

/// A new holding. Securities need `instrumentId`; a starting quantity is recorded as an opening buy at `avgPrice`,
/// a balance or manual value as a `value_update`.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateHolding {
    /// `security`, `cash`, `deposit`, `manual`.
    #[schema(example = "security")]
    pub kind: String,
    /// Defaults to the instrument's name.
    #[validate(length(min = 1, max = 120, message = "Il nome deve avere da 1 a 120 caratteri"))]
    #[schema(min_length = 1, max_length = 120)]
    pub name: Option<String>,
    /// Defaults to the account category matching the instrument's default category.
    pub category_id: Option<Uuid>,
    pub platform_id: Option<Uuid>,
    pub connection_id: Option<Uuid>,
    pub instrument_id: Option<Uuid>,
    #[validate(length(max = 120, message = "Il luogo può avere al massimo 120 caratteri"))]
    #[schema(max_length = 120)]
    pub location: Option<String>,
    /// Securities: starting quantity, recorded as an opening buy at `avgPrice`.
    pub quantity: Option<Decimal>,
    pub avg_price: Option<Decimal>,
    /// Date of the opening entry (default today).
    pub opened_on: Option<NaiveDate>,
    /// Cash and deposit accounts.
    pub balance: Option<Decimal>,
    /// Manual assets.
    pub manual_value: Option<Decimal>,
    pub interest_rate: Option<Decimal>,
}

/// Holding changes; absent fields are kept, `null` clears `platformId` and `interestRate`. Quantities change only
/// through transactions.
#[derive(Debug, Deserialize, Validate, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateHolding {
    #[validate(length(min = 1, max = 120, message = "Il nome deve avere da 1 a 120 caratteri"))]
    #[schema(min_length = 1, max_length = 120)]
    pub name: Option<String>,
    pub category_id: Option<Uuid>,
    #[validate(length(max = 120, message = "Il luogo può avere al massimo 120 caratteri"))]
    #[schema(max_length = 120)]
    pub location: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<Uuid>)]
    pub platform_id: Option<Option<Uuid>>,
    #[serde(default, deserialize_with = "double_option")]
    #[schema(value_type = Option<f64>)]
    pub interest_rate: Option<Option<Decimal>>,
    /// Manual assets only; recorded as a `value_update`.
    pub manual_value: Option<Decimal>,
    /// Cash and deposit accounts only; recorded as a `value_update`.
    pub balance: Option<Decimal>,
}

// ---------- building DTOs ----------

/// Catalog and account rows needed to describe holdings.
pub(super) struct Lookup {
    pub categories: HashMap<Uuid, asset_categories::Model>,
    pub platforms: HashMap<Uuid, platforms::Model>,
    pub instruments: HashMap<Uuid, instruments::Model>,
    pub quotes: HashMap<Uuid, quotes::Model>,
}

impl Lookup {
    pub async fn load(db: &impl ConnectionTrait, account_id: Uuid, rows: &[holdings::Model]) -> ApiResult<Self> {
        let categories = asset_categories::Entity::find()
            .filter(asset_categories::Column::AccountId.eq(account_id))
            .all(db)
            .await?
            .into_iter()
            .map(|c| (c.id, c))
            .collect();
        let platform_ids: Vec<Uuid> = rows.iter().filter_map(|h| h.platform_id).collect();
        let platforms = if platform_ids.is_empty() {
            HashMap::new()
        } else {
            platforms::Entity::find()
                .filter(platforms::Column::Id.is_in(platform_ids))
                .all(db)
                .await?
                .into_iter()
                .map(|p| (p.id, p))
                .collect()
        };
        let instrument_ids: Vec<Uuid> = rows.iter().filter_map(|h| h.instrument_id).collect();
        let instruments = if instrument_ids.is_empty() {
            HashMap::new()
        } else {
            instruments::Entity::find()
                .filter(instruments::Column::Id.is_in(instrument_ids.clone()))
                .all(db)
                .await?
                .into_iter()
                .map(|i| (i.id, i))
                .collect()
        };
        let quotes = quotes_for(db, instrument_ids).await?;
        Ok(Self { categories, platforms, instruments, quotes })
    }

    pub fn quote(&self, h: &holdings::Model) -> Option<&quotes::Model> {
        h.instrument_id.and_then(|i| self.quotes.get(&i))
    }

    /// Current value: closed holdings are worth 0 in the portfolio.
    pub fn value(&self, h: &holdings::Model) -> Decimal {
        if h.closed_at.is_some() { Decimal::ZERO } else { holding_value(h, self.quote(h).map(|q| q.price)) }
    }

    pub fn dto(&self, h: &holdings::Model, total: Decimal) -> HoldingDto {
        let quote = self.quote(h);
        let value = self.value(h);
        let cost = holding_cost(h).filter(|_| h.closed_at.is_none());
        let gain = cost.map(|c| money(value - c));
        HoldingDto {
            id: h.id,
            name: h.name.clone(),
            kind: h.kind.clone(),
            location: h.location.clone(),
            category_id: h.category_id,
            category: self.categories.get(&h.category_id).map(|c| CategoryRef {
                id: c.id,
                key: c.key.clone(),
                label: c.label.clone(),
                color: c.color.clone(),
                role: c.role.clone(),
            }),
            platform: h.platform_id.and_then(|p| self.platforms.get(&p)).cloned().map(Into::into),
            connection_id: h.connection_id,
            instrument: h.instrument_id.and_then(|i| self.instruments.get(&i)).map(|i| InstrumentRef {
                id: i.id,
                name: i.name.clone(),
                ticker: i.ticker.clone(),
                isin: i.isin.clone(),
                kind: i.kind.clone(),
                ter_pct: i.ter_pct,
                tax_regime: i.tax_regime.clone(),
            }),
            quantity: h.quantity,
            avg_price: h.avg_price,
            price: quote.map(|q| q.price),
            change_pct_day: quote.map(|q| q.change_pct_day),
            price_as_of: quote.map(|q| q.as_of),
            value,
            cost,
            gain,
            gain_pct: cost.zip(gain).filter(|(c, _)| !c.is_zero()).map(|(c, g)| pct(share_pct(g, c))),
            weight_pct: pct(share_pct(value, total)),
            balance: h.balance,
            manual_value: h.manual_value,
            interest_rate: h.interest_rate,
            closed_at: h.closed_at,
            created_at: h.created_at,
            updated_at: h.updated_at,
        }
    }
}

async fn open_holdings(db: &impl ConnectionTrait, account_id: Uuid) -> ApiResult<Vec<holdings::Model>> {
    Ok(holdings::Entity::find()
        .filter(holdings::Column::AccountId.eq(account_id))
        .filter(holdings::Column::ClosedAt.is_null())
        .order_by_asc(holdings::Column::CreatedAt)
        .all(db)
        .await?)
}

/// One holding as a DTO, weighted against the account's open holdings.
async fn holding_dto(db: &impl ConnectionTrait, account_id: Uuid, h: &holdings::Model) -> ApiResult<HoldingDto> {
    let open = open_holdings(db, account_id).await?;
    let mut rows = open.clone();
    if h.closed_at.is_some() {
        rows.push(h.clone());
    }
    let lookup = Lookup::load(db, account_id, &rows).await?;
    let total: Decimal = open.iter().map(|o| lookup.value(o)).sum();
    // The row may have just changed: describe the fresh one.
    Ok(lookup.dto(h, total))
}

async fn category_of(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<asset_categories::Model> {
    asset_categories::Entity::find_by_id(id)
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or_else(|| invalid("categoryId", "Categoria non trovata"))
}

/// The account category an instrument goes to when none is chosen: one with the instrument's role (from the catalog's
/// `default_category` key, else its kind), preferring the category whose key is that `default_category`, then the
/// first in display order. Works with renamed or user-made categories, since only the role is matched.
pub(super) async fn default_category(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    instrument: &instruments::Model,
) -> ApiResult<Option<asset_categories::Model>> {
    let role = category::instrument_role(instrument.default_category.as_deref(), &instrument.kind);
    let candidates = asset_categories::Entity::find()
        .filter(asset_categories::Column::AccountId.eq(account_id))
        .filter(asset_categories::Column::Role.eq(role))
        .order_by_asc(asset_categories::Column::Sort)
        .all(db)
        .await?;
    let preferred = instrument.default_category.as_deref();
    let by_key = candidates.iter().position(|c| Some(c.key.as_str()) == preferred);
    Ok(match by_key {
        Some(i) => candidates.into_iter().nth(i),
        None => candidates.into_iter().next(),
    })
}

// ---------- handlers ----------

/// Open holdings of the account, by value, optionally filtered by category and platform.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/holdings",
    operation_id = "listHoldings",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), ListQuery),
    responses(
        (status = 200, description = "Posizioni aperte", body = Vec<HoldingDto>),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o categoria non trovati", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<ListQuery>,
) -> ApiResult<Json<Vec<HoldingDto>>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let open = open_holdings(&state.db, account_id).await?;
    let lookup = Lookup::load(&state.db, account_id, &open).await?;
    let total: Decimal = open.iter().map(|h| lookup.value(h)).sum();
    let category = match q.category.as_deref().filter(|c| !c.is_empty()) {
        None => None,
        Some(c) => {
            let found = lookup.categories.values().find(|cat| cat.key == c || cat.id.to_string() == c);
            Some(found.map(|cat| cat.id).ok_or(ApiError::NotFound("category"))?)
        }
    };
    let mut out: Vec<HoldingDto> = open
        .iter()
        .filter(|h| category.is_none_or(|c| h.category_id == c))
        .filter(|h| q.platform.is_none_or(|p| h.platform_id == Some(p)))
        .map(|h| lookup.dto(h, total))
        .collect();
    out.sort_by_key(|h| std::cmp::Reverse(h.value));
    Ok(Json(out))
}

/// One holding, open or closed, with its latest transactions.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/holdings/{id}",
    operation_id = "getHolding",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Posizione"),
    ),
    responses(
        (status = 200, description = "Posizione con gli ultimi movimenti", body = HoldingDetailDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o posizione non trovati", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<HoldingDetailDto>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let h = find_holding(&state.db, account_id, id).await?;
    let holding = holding_dto(&state.db, account_id, &h).await?;
    let recent = transactions::Entity::find()
        .filter(transactions::Column::HoldingId.eq(h.id))
        .order_by_desc(transactions::Column::TradeDate)
        .order_by_desc(transactions::Column::Id)
        .limit(RECENT_TRANSACTIONS)
        .all(&state.db)
        .await?;
    let recent_transactions = tx::to_dtos(&state.db, account_id, recent).await?;
    Ok(Json(HoldingDetailDto { holding, recent_transactions }))
}

/// Add a holding, with its opening entry when a quantity, balance or value is given.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/holdings",
    operation_id = "createHolding",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = CreateHolding,
    responses(
        (status = 201, description = "Posizione creata", body = HoldingDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Campi non validi o incoerenti con il tipo di posizione", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateHolding>,
) -> ApiResult<(StatusCode, Json<HoldingDto>)> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    one_of("kind", &req.kind, &HoldingKind::KEYS)?;
    let kind = HoldingKind::parse(&req.kind).ok_or_else(|| invalid("kind", UNKNOWN_KIND))?;
    let db = &state.db;

    let instrument = match req.instrument_id {
        Some(id) => Some(find_instrument(db, "instrumentId", id).await?),
        None => None,
    };
    if kind == HoldingKind::Security && instrument.is_none() {
        return Err(invalid("instrumentId", "Scegli lo strumento del titolo"));
    }
    if kind != HoldingKind::Security && (req.quantity.is_some() || req.avg_price.is_some()) {
        return Err(invalid("quantity", "Solo i titoli hanno una quantità"));
    }
    if req.balance.is_some() && !matches!(kind, HoldingKind::Cash | HoldingKind::Deposit) {
        return Err(invalid("balance", ONLY_CASH_HAS_BALANCE));
    }
    if req.manual_value.is_some() && kind != HoldingKind::Manual {
        return Err(invalid("manualValue", ONLY_MANUAL_HAS_VALUE));
    }
    if req.quantity.is_some_and(|q| q < Decimal::ZERO) {
        return Err(invalid("quantity", NOT_NEGATIVE));
    }
    if req.avg_price.is_some_and(|p| p < Decimal::ZERO) {
        return Err(invalid("avgPrice", NOT_NEGATIVE));
    }
    let opening_qty = req.quantity.filter(|q| *q > Decimal::ZERO);
    if opening_qty.is_some() && req.avg_price.is_none() {
        return Err(invalid("avgPrice", "Indica il prezzo medio della quantità iniziale"));
    }
    if req.manual_value.is_some_and(|v| v < Decimal::ZERO) {
        return Err(invalid("manualValue", NOT_NEGATIVE));
    }
    let today = Utc::now().date_naive();
    let opened_on = req.opened_on.unwrap_or(today);
    if opened_on > today {
        return Err(invalid("openedOn", NOT_IN_FUTURE));
    }

    let category = match req.category_id {
        Some(id) => category_of(db, account_id, id).await?,
        None => match &instrument {
            Some(i) => default_category(db, account_id, i).await?.ok_or_else(|| {
                invalid("categoryId", "Scegli una categoria: lo strumento non ne ha una predefinita in questo conto")
            })?,
            None => return Err(invalid("categoryId", REQUIRED)),
        },
    };
    if let Some(p) = req.platform_id {
        find_platform(db, ctx.household_id(), "platformId", p).await?;
    }
    if let Some(c) = req.connection_id {
        connections::Entity::find_by_id(c)
            .filter(connections::Column::AccountId.eq(account_id))
            .one(db)
            .await?
            .ok_or_else(|| invalid("connectionId", "Collegamento non trovato"))?;
    }
    let name = match (req.name.as_deref().map(str::trim).filter(|n| !n.is_empty()), &instrument) {
        (Some(n), _) => n.to_owned(),
        (None, Some(i)) => i.name.clone(),
        (None, None) => return Err(invalid("name", REQUIRED)),
    };

    let now = Utc::now();
    let txn = state.db.begin().await?;
    let mut holding = holdings::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(account_id),
        platform_id: Set(req.platform_id),
        connection_id: Set(req.connection_id),
        instrument_id: Set(instrument.as_ref().map(|i| i.id)),
        category_id: Set(category.id),
        name: Set(name),
        location: Set(req.location.map(|l| l.trim().to_owned()).unwrap_or_default()),
        kind: Set(kind.as_str().into()),
        quantity: Set((kind == HoldingKind::Security).then_some(Decimal::ZERO)),
        avg_price: Set(None),
        balance: Set(matches!(kind, HoldingKind::Cash | HoldingKind::Deposit).then_some(Decimal::ZERO)),
        manual_value: Set(None),
        interest_rate: Set(req.interest_rate),
        closed_at: Set(None),
        created_at: Set(now.into()),
        updated_at: Set(now.into()),
    }
    .insert(&txn)
    .await?;

    let person = Some(ctx.person_id());
    let opening = match kind {
        HoldingKind::Security => opening_qty.map(|q| {
            let mut t = NewTransaction::new(TxKind::Buy, opened_on);
            t.quantity = Some(q);
            t.unit_price = req.avg_price;
            t.amount = Some(money(q * req.avg_price.unwrap_or_default()));
            t
        }),
        HoldingKind::Cash | HoldingKind::Deposit => req.balance.map(|b| {
            let mut t = NewTransaction::new(TxKind::ValueUpdate, opened_on);
            t.amount = Some(b);
            t
        }),
        HoldingKind::Manual => req.manual_value.map(|v| {
            let mut t = NewTransaction::new(TxKind::ValueUpdate, opened_on);
            t.amount = Some(v);
            t
        }),
    };
    if let Some(mut t) = opening {
        t.note = Some("Posizione iniziale".into());
        holding = tx::record(&txn, account_id, person, holding.id, t).await?.1;
    }

    let dto = holding_dto(&txn, account_id, &holding).await?;
    audit::Event::on(&ctx, "holding.created", Some(holding.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

/// Edit an open holding; a new balance or manual value is recorded as a `value_update`.
#[utoipa::path(
    patch,
    path = "/accounts/{account_id}/holdings/{id}",
    operation_id = "updateHolding",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Posizione"),
    ),
    request_body = UpdateHolding,
    responses(
        (status = 200, description = "Posizione aggiornata", body = HoldingDto),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o posizione non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "La posizione è chiusa", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Campi non validi o incoerenti con il tipo di posizione", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateHolding>,
) -> ApiResult<Json<HoldingDto>> {
    req.validate()?;
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find_holding(&state.db, account_id, id).await?;
    if existing.closed_at.is_some() {
        return Err(ApiError::Conflict(HOLDING_CLOSED.into()));
    }
    let kind = HoldingKind::parse(&existing.kind).ok_or_else(|| anyhow::anyhow!("unknown holding kind"))?;
    if req.manual_value.is_some() && kind != HoldingKind::Manual {
        return Err(invalid("manualValue", format!("{ONLY_MANUAL_HAS_VALUE}: registra un movimento")));
    }
    if req.balance.is_some() && !matches!(kind, HoldingKind::Cash | HoldingKind::Deposit) {
        return Err(invalid("balance", ONLY_CASH_HAS_BALANCE));
    }
    if req.manual_value.is_some_and(|v| v < Decimal::ZERO) {
        return Err(invalid("manualValue", NOT_NEGATIVE));
    }
    if let Some(c) = req.category_id {
        category_of(&state.db, account_id, c).await?;
    }
    if let Some(Some(p)) = req.platform_id {
        find_platform(&state.db, ctx.household_id(), "platformId", p).await?;
    }

    let txn = state.db.begin().await?;
    let before = existing.clone();
    let mut am = existing.into_active_model();
    if let Some(name) = req.name.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        am.name = Set(name.to_owned());
    }
    if let Some(c) = req.category_id {
        am.category_id = Set(c);
    }
    if let Some(l) = req.location {
        am.location = Set(l.trim().to_owned());
    }
    if let Some(p) = req.platform_id {
        am.platform_id = Set(p);
    }
    if let Some(r) = req.interest_rate {
        am.interest_rate = Set(r);
    }
    am.updated_at = Set(Utc::now().into());
    let mut holding = am.update(&txn).await?;
    if let Some(value) = req.manual_value.or(req.balance) {
        holding = tx::set_value(&txn, account_id, Some(ctx.person_id()), holding.id, value).await?.1;
    }
    let dto = holding_dto(&txn, account_id, &holding).await?;
    audit::Event::on(&ctx, "holding.updated", Some(id))
        .before(tx::HoldingStateDto::from(&before))
        .after(&dto)
        .record(&txn)
        .await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Close a holding; its history stays for taxes.
#[utoipa::path(
    delete,
    path = "/accounts/{account_id}/holdings/{id}",
    operation_id = "closeHolding",
    tag = "portfolio",
    security(("bearer" = [])),
    params(
        ("account_id" = Uuid, Path, description = "Conto"),
        ("id" = Uuid, Path, description = "Posizione"),
    ),
    responses(
        (status = 204, description = "Posizione chiusa"),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto o posizione non trovati", body = crate::openapi::ErrorResponse),
        (status = 409, description = "La posizione è già chiusa", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn close(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = ctx(&state, &user, account_id, Access::Write).await?;
    let existing = find_holding(&state.db, account_id, id).await?;
    if existing.closed_at.is_some() {
        return Err(ApiError::Conflict("La posizione è già chiusa".into()));
    }
    let txn = state.db.begin().await?;
    let mut am = existing.into_active_model();
    let now = Utc::now();
    am.closed_at = Set(Some(now.into()));
    am.updated_at = Set(now.into());
    let closed = am.update(&txn).await?;
    audit::Event::on(&ctx, "holding.closed", Some(id)).after(tx::HoldingStateDto::from(&closed)).record(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
