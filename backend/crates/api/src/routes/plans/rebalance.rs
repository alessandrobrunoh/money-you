//! Rebalance (4.6): computed from live values and the active plan's targets; applying it only adds `rebalance`
//! items to the current monthly run (the app never trades, D2).

use crate::extract::Path;
use axum::{Json, Router, extract::State, routing::post};
use entity::monthly_run_items;
use rust_decimal::Decimal;
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter, Set, TransactionTrait};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    invalid,
    monthly::{RunDto, build, next_sort, open_current, refresh_total, require_open, run_items},
    promote_due,
};
use crate::{
    audit,
    auth::AuthUser,
    authz::{self, Permission},
    domain::{
        rebalance::{self, CategoryInput, Mode},
        valuation::{self, money},
    },
    error::{ApiError, ApiResult},
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/rebalance/preview", post(preview))
        .route("/accounts/{account_id}/rebalance/apply", post(apply))
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct RebalanceRequest {
    /// New money for this month (≥ 0).
    #[schema(example = 500)]
    pub amount: Decimal,
    pub mode: Mode,
    /// Apply only: skip this month's plan items that are still to do ("invece del piano standard").
    #[serde(default)]
    pub replace_plan_items: bool,
}

/// One asset category before and after the moves.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RebalanceCategory)]
pub struct CategoryMove {
    pub category_id: Uuid,
    pub key: String,
    pub label: String,
    pub color: String,
    pub current: Decimal,
    pub current_pct: Decimal,
    pub target_pct: Decimal,
    pub target_value: Decimal,
    pub buy: Decimal,
    pub sell: Decimal,
    pub after: Decimal,
    pub after_pct: Decimal,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RebalanceMove)]
pub struct Move {
    pub category_id: Uuid,
    pub label: String,
    /// `buy` or `sell`.
    #[schema(value_type = String, example = "buy")]
    pub side: &'static str,
    pub amount: Decimal,
}

/// The moves that bring the portfolio towards the active plan's targets, with adherence before and after.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RebalancePreview)]
pub struct Preview {
    pub plan_id: Uuid,
    pub mode: Mode,
    pub amount: Decimal,
    pub total_before: Decimal,
    pub total_after: Decimal,
    pub adherence_before: Decimal,
    pub adherence_after: Decimal,
    pub bought: Decimal,
    pub sold: Decimal,
    pub categories: Vec<CategoryMove>,
    pub moves: Vec<Move>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = RebalanceApplied)]
pub struct Applied {
    pub preview: Preview,
    /// The current month with the `rebalance` items added.
    pub run: RunDto,
}

/// Compute the moves without saving anything.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/rebalance/preview",
    operation_id = "previewRebalance",
    tag = "plans",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = RebalanceRequest,
    responses(
        (status = 200, description = "Anteprima del ribilanciamento", body = Preview),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Il conto non ha un piano attivo", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Importo non valido", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn preview(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<RebalanceRequest>,
) -> ApiResult<Json<Preview>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::AccountView)?;
    ctx.require(Permission::BalanceView)?;
    Ok(Json(compute(&state, account_id, &req).await?))
}

/// Add the moves to the current month as `rebalance` items (replacing earlier ones still to do). Nothing is traded.
#[utoipa::path(
    post,
    path = "/accounts/{account_id}/rebalance/apply",
    operation_id = "applyRebalance",
    tag = "plans",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto")),
    request_body = RebalanceRequest,
    responses(
        (status = 200, description = "Mosse aggiunte al piano del mese", body = Applied),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante o conto in sola lettura", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
        (status = 409, description = "Nessun piano attivo o mese chiuso", body = crate::openapi::ErrorResponse),
        (status = 422, description = "Importo non valido", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn apply(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<RebalanceRequest>,
) -> ApiResult<Json<Applied>> {
    let ctx = authz::account(&state.db, &user, account_id).await?;
    ctx.require(Permission::PlanEdit)?;
    ctx.require(Permission::BalanceView)?;
    ctx.require_writable()?;
    let preview = compute(&state, account_id, &req).await?;
    let run = open_current(&state, account_id).await?;
    require_open(&run)?;

    let txn = state.db.begin().await?;
    // Re-applying replaces the previous rebalance moves that are still to do.
    monthly_run_items::Entity::delete_many()
        .filter(monthly_run_items::Column::RunId.eq(run.id))
        .filter(monthly_run_items::Column::Source.eq("rebalance"))
        .filter(monthly_run_items::Column::State.eq("todo"))
        .exec(&txn)
        .await?;
    if req.replace_plan_items {
        for item in run_items(&txn, run.id).await? {
            if item.source == "plan" && item.state == "todo" {
                let mut am = item.into_active_model();
                am.state = Set("skipped".into());
                am.update(&txn).await?;
            }
        }
    }
    let mut sort = next_sort(&txn, run.id).await?;
    for m in &preview.moves {
        let (verb, amount) = if m.side == "buy" { ("Compra", m.amount) } else { ("Vendi", -m.amount) };
        monthly_run_items::ActiveModel {
            id: Set(Uuid::now_v7()),
            run_id: Set(run.id),
            plan_item_id: Set(None),
            label: Set(format!("{verb} {}", m.label)),
            kind: Set("rebalance".into()),
            category_id: Set(Some(m.category_id)),
            amount: Set(amount),
            due_day: Set(None),
            state: Set("todo".into()),
            source: Set("rebalance".into()),
            transaction_id: Set(None),
            done_at: Set(None),
            sort: Set(sort),
            ..Default::default()
        }
        .insert(&txn)
        .await?;
        sort += 1;
    }
    let run = refresh_total(&txn, run).await?;
    audit::Event::on(&ctx, "rebalance.applied", Some(run.id))
        .after(json!({
            "mode": preview.mode,
            "amount": preview.amount,
            "bought": preview.bought,
            "sold": preview.sold,
            "replacePlanItems": req.replace_plan_items,
        }))
        .record(&txn)
        .await?;
    txn.commit().await?;
    let run = build(&state.db, run).await?;
    Ok(Json(Applied { preview, run }))
}

async fn compute(state: &AppState, account_id: Uuid, req: &RebalanceRequest) -> ApiResult<Preview> {
    if req.amount < Decimal::ZERO || req.amount > Decimal::from(1_000_000_000) {
        return Err(invalid("amount", "range", "L'importo va da 0 a 1.000.000.000 €"));
    }
    promote_due(state, account_id).await?;
    let valuation = valuation::load(&state.db, account_id).await?;
    let plan = valuation.active_plan.clone().ok_or_else(|| ApiError::Conflict(super::NO_ACTIVE_PLAN.into()))?;
    let cats = &valuation.allocation.categories;
    let inputs: Vec<CategoryInput> = cats
        .iter()
        .map(|c| CategoryInput {
            id: c.category_id,
            current: c.value,
            target_pct: valuation.targets.get(&c.category_id).copied().unwrap_or_default(),
        })
        .collect();
    let amount = money(req.amount);
    let result = rebalance::compute(&inputs, amount, req.mode);

    let mut categories = Vec::with_capacity(cats.len());
    let mut moves = Vec::new();
    for (c, r) in cats.iter().zip(&result.categories) {
        let (buy, sell) = if r.delta.is_sign_negative() { (Decimal::ZERO, -r.delta) } else { (r.delta, Decimal::ZERO) };
        if !r.delta.is_zero() {
            moves.push(Move {
                category_id: c.category_id,
                label: c.label.clone(),
                side: if buy > Decimal::ZERO { "buy" } else { "sell" },
                amount: buy.max(sell),
            });
        }
        categories.push(CategoryMove {
            category_id: c.category_id,
            key: c.key.clone(),
            label: c.label.clone(),
            color: c.color.clone(),
            current: r.current,
            current_pct: r.current_pct,
            target_pct: r.target_pct,
            target_value: r.target_value,
            buy,
            sell,
            after: r.after,
            after_pct: r.after_pct,
        });
    }
    Ok(Preview {
        plan_id: plan.id,
        mode: req.mode,
        amount,
        total_before: result.total_before,
        total_after: result.total_after,
        adherence_before: result.adherence_before,
        adherence_after: result.adherence_after,
        bought: result.bought(),
        sold: result.sold(),
        categories,
        moves,
    })
}
