//! Loans (5.3): the contract terms are stored; residual, interest and schedule are always computed from them.

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::get,
};
use chrono::{DateTime, Datelike, FixedOffset, NaiveDate, Utc};
use entity::{loans, recurring_costs};
use rust_decimal::Decimal;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, Set,
    TransactionTrait, sea_query::Expr,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

use super::{invalid, positive, read_ctx, write_ctx};
use crate::{
    audit,
    auth::AuthUser,
    domain::{
        format as fmt,
        loan::{self, Instalment, MAX_INSTALMENTS, Progress},
        valuation::money,
    },
    error::{ApiError, ApiResult},
    state::AppState,
};

/// Tolerance between the stored instalment and the computed one before warning.
const INSTALMENT_TOLERANCE: Decimal = Decimal::ONE;
/// Upcoming instalments shown on the loan detail.
const NEXT_INSTALMENTS: usize = 3;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accounts/{account_id}/loans", get(list).post(create))
        .route("/accounts/{account_id}/loans/{id}", get(detail).patch(update).delete(remove))
        .route("/accounts/{account_id}/loans/{id}/schedule", get(schedule))
}

// ---------- DTOs ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoanDto {
    pub id: Uuid,
    pub title: String,
    pub lender: String,
    pub principal: Decimal,
    pub tan_pct: Decimal,
    pub taeg_pct: Decimal,
    pub instalments: i32,
    /// The instalment written in the contract.
    pub instalment_amount: Decimal,
    /// The French-amortisation instalment for principal, TAN and duration.
    pub computed_instalment: Decimal,
    pub first_due_date: NaiveDate,
    #[serde(flatten)]
    pub progress: Progress,
    /// Set when the contract instalment differs from the computed one by more than 1 €.
    pub warning: Option<String>,
    /// The recurring cost that brings the instalment into the monthly fixed costs, if any.
    pub recurring_cost_id: Option<Uuid>,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoanDetailDto {
    #[serde(flatten)]
    pub loan: LoanDto,
    pub next_instalments: Vec<Instalment>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleDto {
    pub loan_id: Uuid,
    pub computed_instalment: Decimal,
    pub stored_instalment: Decimal,
    pub warning: Option<String>,
    pub total_interest: Decimal,
    pub total_paid: Decimal,
    pub instalments: Vec<Instalment>,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct CreateLoan {
    #[validate(length(min = 1, max = 120))]
    pub title: String,
    #[validate(length(min = 1, max = 120))]
    pub lender: String,
    pub principal: Decimal,
    pub tan_pct: Decimal,
    /// Defaults to the TAN.
    pub taeg_pct: Option<Decimal>,
    #[validate(range(min = 1, max = 600))]
    pub instalments: i32,
    /// Defaults to the computed French instalment.
    pub instalment_amount: Option<Decimal>,
    pub first_due_date: NaiveDate,
    /// Also create the monthly recurring cost (`cost_group = loans`) so the instalment counts in fixed costs.
    #[serde(default)]
    pub create_recurring_cost: bool,
}

#[derive(Debug, Deserialize, Validate)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLoan {
    #[validate(length(min = 1, max = 120))]
    pub title: Option<String>,
    #[validate(length(min = 1, max = 120))]
    pub lender: Option<String>,
    pub principal: Option<Decimal>,
    pub tan_pct: Option<Decimal>,
    pub taeg_pct: Option<Decimal>,
    #[validate(range(min = 1, max = 600))]
    pub instalments: Option<i32>,
    pub instalment_amount: Option<Decimal>,
    pub first_due_date: Option<NaiveDate>,
}

// ---------- helpers ----------

fn rate(field: &'static str, v: Decimal) -> ApiResult<()> {
    if v < Decimal::ZERO || v > Decimal::ONE_HUNDRED {
        Err(invalid(field, "range", "must be between 0 and 100"))
    } else {
        Ok(())
    }
}

fn n(l: &loans::Model) -> u32 {
    l.instalments.clamp(0, MAX_INSTALMENTS) as u32
}

fn mismatch_warning(stored: Decimal, computed: Decimal) -> Option<String> {
    ((stored - computed).abs() > INSTALMENT_TOLERANCE).then(|| {
        format!(
            "La rata del contratto ({}) differisce dalla rata calcolata ({}): controlla TAN, durata e importo.",
            fmt::eur(stored),
            fmt::eur(computed)
        )
    })
}

fn to_dto(l: loans::Model, recurring_cost_id: Option<Uuid>, rows: &[Instalment], today: NaiveDate) -> LoanDto {
    let computed = loan::instalment(l.principal, l.tan_pct, n(&l));
    LoanDto {
        progress: loan::progress(l.principal, rows, today),
        warning: mismatch_warning(l.instalment_amount, computed),
        computed_instalment: computed,
        id: l.id,
        title: l.title,
        lender: l.lender,
        principal: money(l.principal),
        tan_pct: l.tan_pct.normalize(),
        taeg_pct: l.taeg_pct.normalize(),
        instalments: l.instalments,
        instalment_amount: money(l.instalment_amount),
        first_due_date: l.first_due_date,
        recurring_cost_id,
        created_at: l.created_at,
    }
}

fn rows_of(l: &loans::Model) -> Vec<Instalment> {
    loan::schedule(l.principal, l.tan_pct, n(l), l.first_due_date)
}

async fn find(db: &impl ConnectionTrait, account_id: Uuid, id: Uuid) -> ApiResult<loans::Model> {
    loans::Entity::find_by_id(id)
        .filter(loans::Column::AccountId.eq(account_id))
        .one(db)
        .await?
        .ok_or(ApiError::NotFound("loan"))
}

async fn linked_cost(db: &impl ConnectionTrait, loan_id: Uuid) -> ApiResult<Option<Uuid>> {
    Ok(recurring_costs::Entity::find()
        .filter(recurring_costs::Column::LoanId.eq(loan_id))
        .order_by_asc(recurring_costs::Column::CreatedAt)
        .one(db)
        .await?
        .map(|c| c.id))
}

async fn dto_for(db: &impl ConnectionTrait, l: loans::Model) -> ApiResult<LoanDto> {
    let cost = linked_cost(db, l.id).await?;
    let rows = rows_of(&l);
    Ok(to_dto(l, cost, &rows, Utc::now().date_naive()))
}

// ---------- handlers ----------

async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
) -> ApiResult<Json<Vec<LoanDto>>> {
    let ctx = read_ctx(&state, &user, account_id).await?;
    let rows = loans::Entity::find()
        .filter(loans::Column::AccountId.eq(ctx.account_id()))
        .order_by_asc(loans::Column::FirstDueDate)
        .all(&state.db)
        .await?;
    let mut out = Vec::with_capacity(rows.len());
    for l in rows {
        out.push(dto_for(&state.db, l).await?);
    }
    Ok(Json(out))
}

async fn detail(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<LoanDetailDto>> {
    let ctx = read_ctx(&state, &user, account_id).await?;
    let l = find(&state.db, ctx.account_id(), id).await?;
    let cost = linked_cost(&state.db, l.id).await?;
    let rows = rows_of(&l);
    let today = Utc::now().date_naive();
    let next_instalments = rows.iter().filter(|i| i.due_date > today).take(NEXT_INSTALMENTS).cloned().collect();
    Ok(Json(LoanDetailDto { loan: to_dto(l, cost, &rows, today), next_instalments }))
}

async fn schedule(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<Json<ScheduleDto>> {
    let ctx = read_ctx(&state, &user, account_id).await?;
    let l = find(&state.db, ctx.account_id(), id).await?;
    let rows = rows_of(&l);
    let computed = loan::instalment(l.principal, l.tan_pct, n(&l));
    let total_interest: Decimal = rows.iter().map(|i| i.interest).sum();
    let total_paid: Decimal = rows.iter().map(|i| i.amount).sum();
    Ok(Json(ScheduleDto {
        loan_id: l.id,
        computed_instalment: computed,
        stored_instalment: money(l.instalment_amount),
        warning: mismatch_warning(l.instalment_amount, computed),
        total_interest,
        total_paid,
        instalments: rows,
    }))
}

async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Json(req): Json<CreateLoan>,
) -> ApiResult<(StatusCode, Json<LoanDto>)> {
    req.validate()?;
    positive("principal", req.principal)?;
    rate("tanPct", req.tan_pct)?;
    let taeg = req.taeg_pct.unwrap_or(req.tan_pct);
    rate("taegPct", taeg)?;
    if let Some(amount) = req.instalment_amount {
        positive("instalmentAmount", amount)?;
    }
    let ctx = write_ctx(&state, &user, account_id).await?;
    let instalment_amount =
        req.instalment_amount.unwrap_or_else(|| loan::instalment(req.principal, req.tan_pct, req.instalments as u32));

    let txn = state.db.begin().await?;
    let now = Utc::now();
    let row = loans::ActiveModel {
        id: Set(Uuid::now_v7()),
        account_id: Set(ctx.account_id()),
        title: Set(req.title.trim().to_owned()),
        lender: Set(req.lender.trim().to_owned()),
        principal: Set(req.principal),
        tan_pct: Set(req.tan_pct),
        taeg_pct: Set(taeg),
        instalments: Set(req.instalments),
        instalment_amount: Set(instalment_amount),
        first_due_date: Set(req.first_due_date),
        created_at: Set(now.into()),
    }
    .insert(&txn)
    .await?;
    let cost_id = if req.create_recurring_cost {
        let cost = recurring_costs::ActiveModel {
            id: Set(Uuid::now_v7()),
            account_id: Set(ctx.account_id()),
            cost_group: Set("loans".into()),
            label: Set(row.title.clone()),
            amount: Set(instalment_amount),
            frequency: Set("monthly".into()),
            due_months: Set(Vec::new()),
            due_day: Set(Some(req.first_due_date.day() as i32)),
            is_estimate: Set(false),
            loan_id: Set(Some(row.id)),
            investment_related: Set(false),
            active: Set(true),
            created_at: Set(now.into()),
        }
        .insert(&txn)
        .await?;
        Some(cost.id)
    } else {
        None
    };
    let rows = rows_of(&row);
    let dto = to_dto(row, cost_id, &rows, now.date_naive());
    audit::Event::on(&ctx, "loan.created", Some(dto.id)).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateLoan>,
) -> ApiResult<Json<LoanDto>> {
    req.validate()?;
    if let Some(v) = req.principal {
        positive("principal", v)?;
    }
    if let Some(v) = req.tan_pct {
        rate("tanPct", v)?;
    }
    if let Some(v) = req.taeg_pct {
        rate("taegPct", v)?;
    }
    if let Some(v) = req.instalment_amount {
        positive("instalmentAmount", v)?;
    }
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let current = find(&txn, ctx.account_id(), id).await?;
    let before = dto_for(&txn, current.clone()).await?;
    let mut active = current.into_active_model();
    if let Some(v) = req.title {
        active.title = Set(v.trim().to_owned());
    }
    if let Some(v) = req.lender {
        active.lender = Set(v.trim().to_owned());
    }
    if let Some(v) = req.principal {
        active.principal = Set(v);
    }
    if let Some(v) = req.tan_pct {
        active.tan_pct = Set(v);
    }
    if let Some(v) = req.taeg_pct {
        active.taeg_pct = Set(v);
    }
    if let Some(v) = req.instalments {
        active.instalments = Set(v);
    }
    if let Some(v) = req.instalment_amount {
        active.instalment_amount = Set(v);
    }
    if let Some(v) = req.first_due_date {
        active.first_due_date = Set(v);
    }
    let updated = active.update(&txn).await?;

    // Keep the linked fixed cost in step with the contract.
    recurring_costs::Entity::update_many()
        .col_expr(recurring_costs::Column::Amount, Expr::value(updated.instalment_amount))
        .col_expr(recurring_costs::Column::DueDay, Expr::value(Some(updated.first_due_date.day() as i32)))
        .filter(recurring_costs::Column::LoanId.eq(updated.id))
        .exec(&txn)
        .await?;

    let dto = dto_for(&txn, updated).await?;
    audit::Event::on(&ctx, "loan.updated", Some(id)).before(&before).after(&dto).record(&txn).await?;
    txn.commit().await?;
    Ok(Json(dto))
}

/// Delete a loan; its linked recurring costs go with it (`ON DELETE CASCADE`).
async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path((account_id, id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    let ctx = write_ctx(&state, &user, account_id).await?;
    let txn = state.db.begin().await?;
    let current = find(&txn, ctx.account_id(), id).await?;
    let before = dto_for(&txn, current.clone()).await?;
    loans::Entity::delete_by_id(current.id).exec(&txn).await?;
    audit::Event::on(&ctx, "loan.deleted", Some(id)).before(&before).record(&txn).await?;
    txn.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use rust_decimal::dec;

    #[test]
    fn mismatch_warning_formats_italian_amounts() {
        assert_eq!(
            super::mismatch_warning(dec!(1250), dec!(1212.3456)).as_deref(),
            Some(
                "La rata del contratto (1.250 €) differisce dalla rata calcolata (1.212,35 €): controlla TAN, durata \
                 e importo."
            )
        );
        assert_eq!(super::mismatch_warning(dec!(100), dec!(100)), None);
    }
}
