//! Taxes and costs (5.4), computed on every read and never stored. Indicative estimates on 2026 Italian rules
//! ([`crate::domain::tax`]):
//!
//! - stamp duty: 0.20% of each security's end-of-year value, pro rata on the days it was held in the year (from the
//!   transaction history; positions still open are assumed held until 31 December). Crypto pays the same 0.20% as
//!   "IC-CRIPTO". Approximation: the end-of-year value is the quantity held at year end × today's quote; a position
//!   closed during the year uses the value at which it was sold.
//! - bank accounts (cash and deposit holdings): flat €34.20 when the average balance of the year is above €5,000,
//!   pro rata on the days the account was open. Approximation: the average is time-weighted from the balances the
//!   recorded transactions produce, over the days observed so far in the year (from the first entry or 1 January,
//!   to today or 31 December), not from the bank's daily statement; snapshots are not used because they hold the
//!   account total, not each bank account.
//! - realized gains: every sell of the account's history replayed at average cost; ETF and fund gains are *redditi
//!   di capitale*, the rest *redditi diversi*; losses offset the year's *redditi diversi* and are carried forward
//!   for four years ([`tax::assess`]).
//! - "if you sold everything today": unrealized gains of open securities, netted per tax class (no carry-forward)
//! - fund costs: `value × TER`, already inside the NAV

use std::collections::{BTreeMap, HashMap};

use crate::extract::Path;
use axum::{
    Json, Router,
    extract::{Query, State},
    routing::get,
};
use chrono::{Datelike, NaiveDate, Utc};
use entity::{holdings, instruments, transactions};
use rust_decimal::Decimal;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{
    Access, ctx,
    transactions::{effective, replay_holding, timeline},
};
use crate::{
    auth::AuthUser,
    domain::{
        tax::{self, GainEvent, IncomeClass, LossPool, TaxRegime, YearAssessment},
        valuation::{holding_cost, holding_value, money, pct, share_pct},
    },
    error::{ApiError, ApiResult},
    routes::catalog::quotes_for,
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new().route("/accounts/{account_id}/taxes", get(taxes))
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TaxQuery {
    /// From 2000 to the current year (the default).
    #[param(example = 2026)]
    pub year: Option<i32>,
}

/// Gains, losses and tax of one tax regime.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxGainLine)]
pub struct GainLine {
    pub regime: TaxRegime,
    #[schema(value_type = String, example = "ETF, azioni e fondi")]
    pub label: &'static str,
    pub rate_pct: Decimal,
    pub gains: Decimal,
    pub losses: Decimal,
    pub net: Decimal,
    /// Losses of previous years applied to this line (always 0 in the unrealized section).
    pub carried_losses_used: Decimal,
    pub tax: Decimal,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxGainSection)]
pub struct GainSection {
    pub lines: Vec<GainLine>,
    pub total_tax: Decimal,
}

/// A sell of the year with its gain at average cost.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxRealizedSell)]
pub struct RealizedSell {
    pub transaction_id: Uuid,
    pub holding_id: Uuid,
    pub name: String,
    pub trade_date: NaiveDate,
    pub regime: TaxRegime,
    /// `redditi_capitale` (ETF, funds) or `redditi_diversi`.
    pub income_class: IncomeClass,
    pub quantity: Decimal,
    pub proceeds: Decimal,
    pub cost: Decimal,
    pub gain: Decimal,
}

/// One holding's share of the stamp duty.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxStampDutyLine)]
pub struct StampDutyLine {
    pub holding_id: Uuid,
    pub name: String,
    /// `securities`, `crypto` (IC-CRIPTO) or `bank_account` (flat duty).
    #[schema(value_type = String, example = "securities")]
    pub kind: &'static str,
    /// End-of-year value (securities, crypto) or average balance (bank accounts).
    pub base: Decimal,
    /// Days held (securities, crypto) or open (bank accounts) in the year.
    pub days: i64,
    pub amount: Decimal,
}

/// Stamp duty of the year: securities, crypto and bank accounts.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxStampDuty)]
pub struct StampDuty {
    pub rate_pct: Decimal,
    /// Securities other than crypto ("Bollo / IVAFE").
    pub securities_base: Decimal,
    pub securities: Decimal,
    pub crypto_base: Decimal,
    pub crypto: Decimal,
    /// `IC-CRIPTO`.
    #[schema(value_type = String, example = "IC-CRIPTO")]
    pub crypto_label: &'static str,
    pub crypto_rate_pct: Decimal,
    /// Flat duty on bank accounts whose average balance is above the threshold.
    pub bank_accounts: Decimal,
    pub bank_account_flat: Decimal,
    pub bank_account_threshold: Decimal,
    pub days_in_year: i64,
    /// Total: securities + crypto + bank accounts.
    pub amount: Decimal,
    pub lines: Vec<StampDutyLine>,
}

/// Yearly cost of one fund: `value × TER`.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxFundCostLine)]
pub struct FundCostLine {
    pub holding_id: Uuid,
    pub name: String,
    pub value: Decimal,
    pub ter_pct: Decimal,
    pub amount: Decimal,
}

/// Fund costs, already inside the NAV.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxFundCosts)]
pub struct FundCosts {
    pub amount: Decimal,
    /// TER weighted on the value of the funds that have one.
    pub weighted_ter_pct: Decimal,
    pub lines: Vec<FundCostLine>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaxTotals {
    pub portfolio_value: Decimal,
    pub annual_costs: Decimal,
    pub annual_costs_pct: Decimal,
    pub realized_tax: Decimal,
    pub unrealized_tax: Decimal,
}

/// Realized gains split into *redditi di capitale* and *redditi diversi*.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxIncomeSummary)]
pub struct IncomeSummary {
    pub capital_gains: Decimal,
    pub capital_tax: Decimal,
    pub other_gains: Decimal,
    pub losses: Decimal,
    pub same_year_offset: Decimal,
    pub carried_forward_used: Decimal,
    pub other_taxable: Decimal,
    pub other_tax: Decimal,
}

/// Losses carried forward ("minusvalenze pregresse").
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxLossCarryForward)]
pub struct LossCarryForward {
    /// How many years a loss stays usable.
    pub years: i32,
    /// Losses of this year left for the next four.
    pub new_this_year: Decimal,
    pub used_this_year: Decimal,
    pub available_next_year: Decimal,
    /// One pool per year of losses, `year − 4 ..= year`.
    pub pools: Vec<LossPool>,
}

/// Taxes and costs of a year, computed on read: indicative estimates on Italian rules.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaxReport {
    pub year: i32,
    pub stamp_duty: StampDuty,
    pub fund_costs: FundCosts,
    pub realized: GainSection,
    pub realized_sells: Vec<RealizedSell>,
    pub income: IncomeSummary,
    /// Losses still available to offset future *redditi diversi* (= `lossCarryForward.availableNextYear`).
    pub losses_carried_forward: Decimal,
    pub loss_carry_forward: LossCarryForward,
    /// "Se vendessi tutto oggi".
    pub unrealized: GainSection,
    pub totals: TaxTotals,
    /// Italian notes on the approximations, ready to show.
    #[schema(value_type = Vec<String>)]
    pub notes: Vec<&'static str>,
}

/// Gains and losses per tax class, then tax on each class's net gain (the "sell everything today" estimate).
fn section(by_regime: &BTreeMap<TaxRegime, (Decimal, Decimal)>, year: i32) -> GainSection {
    let lines: Vec<GainLine> = by_regime
        .iter()
        .map(|(regime, (gains, losses))| {
            let (gains, losses) = (*gains, *losses);
            let rate = tax::capital_gains_rate_pct(*regime, year);
            let net = gains - losses;
            GainLine {
                regime: *regime,
                label: regime.label(),
                rate_pct: rate,
                gains: money(gains),
                losses: money(losses),
                net: money(net),
                carried_losses_used: Decimal::ZERO,
                tax: tax::tax_on_gain(net, rate),
            }
        })
        .collect();
    let total_tax = lines.iter().map(|l| l.tax).sum();
    GainSection { lines, total_tax }
}

/// The realized section from the assessment: same shape as before, tax by the capital/diversi rules.
fn realized_section(a: &YearAssessment) -> GainSection {
    let lines: Vec<GainLine> = a
        .regimes
        .iter()
        .map(|r| GainLine {
            regime: r.regime,
            label: r.regime.label(),
            rate_pct: r.rate_pct,
            gains: r.gains,
            losses: r.losses,
            net: r.gains - r.losses,
            carried_losses_used: r.carried_losses_used,
            tax: r.tax,
        })
        .collect();
    GainSection { lines, total_tax: a.total_tax }
}

fn add_gain(map: &mut BTreeMap<TaxRegime, (Decimal, Decimal)>, regime: TaxRegime, gain: Decimal) {
    let e = map.entry(regime).or_default();
    if gain >= Decimal::ZERO {
        e.0 += gain;
    } else {
        e.1 -= gain;
    }
}

/// Stamp-duty base of one security for `year`: `(end-of-year value, days held)`, or `None` if not held that year.
fn security_stamp_base(
    h: &holdings::Model,
    txs: &[transactions::Model],
    price: Option<Decimal>,
    year: i32,
) -> ApiResult<Option<(Decimal, i64)>> {
    let (from, to) = (tax::year_start(year), tax::year_end(year));
    let states = timeline(h, txs)?;
    let quantities: Vec<(NaiveDate, Decimal)> = states.iter().map(|(d, s)| (*d, s.quantity)).collect();
    let days = tax::held_days(&quantities, from, to);
    if days == 0 {
        return Ok(None);
    }
    let end_qty = tax::value_on(&quantities, to);
    if end_qty > Decimal::ZERO {
        return Ok(Some((money(end_qty * price.or(h.avg_price).unwrap_or_default()), days)));
    }
    // Closed during the year: the value of the last entry that brought the quantity to zero.
    let mut base = Decimal::ZERO;
    let mut held = Decimal::ZERO;
    for (t, (_, s)) in effective(txs).into_iter().zip(&states) {
        if (from..=to).contains(&t.trade_date) && s.quantity.is_zero() && held > Decimal::ZERO {
            let unit = t.unit_price.or_else(|| t.quantity.filter(|q| !q.is_zero()).map(|q| t.amount / q));
            base = money(held * unit.unwrap_or_default());
        }
        held = s.quantity;
    }
    Ok(Some((base, days)))
}

/// Flat duty of one bank account for `year`: `(average balance, days open)`, or `None` if it was not open.
fn bank_account_base(
    h: &holdings::Model,
    txs: &[transactions::Model],
    year: i32,
    today: NaiveDate,
) -> ApiResult<Option<(Decimal, i64)>> {
    let states = timeline(h, txs)?;
    let balances: Vec<(NaiveDate, Decimal)> = states.iter().map(|(d, s)| (*d, s.balance)).collect();
    let Some(first) = balances.first().map(|(d, _)| *d) else { return Ok(None) };
    let open_from = first.max(tax::year_start(year));
    let open_to = h.closed_at.map(|c| c.date_naive()).unwrap_or(NaiveDate::MAX).min(tax::year_end(year));
    if open_from > open_to {
        return Ok(None);
    }
    let observed_to = open_to.min(today);
    let average =
        if observed_to < open_from { Decimal::ZERO } else { tax::average_balance(&balances, open_from, observed_to) };
    Ok(Some((money(average), (open_to - open_from).num_days() + 1)))
}

/// Taxes and costs of a year: stamp duty, fund costs, realized and unrealized gains, losses carried forward.
#[utoipa::path(
    get,
    path = "/accounts/{account_id}/taxes",
    operation_id = "getPortfolioTaxes",
    tag = "portfolio",
    security(("bearer" = [])),
    params(("account_id" = Uuid, Path, description = "Conto"), TaxQuery),
    responses(
        (status = 200, description = "Tasse e costi dell'anno", body = TaxReport),
        (status = 400, description = "Anno non valido", body = crate::openapi::ErrorResponse),
        (status = 401, description = "Accesso richiesto", body = crate::openapi::ErrorResponse),
        (status = 403, description = "Permesso mancante", body = crate::openapi::ErrorResponse),
        (status = 404, description = "Conto non trovato", body = crate::openapi::ErrorResponse),
    )
)]
pub(super) async fn taxes(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<TaxQuery>,
) -> ApiResult<Json<TaxReport>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let today = Utc::now().date_naive();
    let current_year = today.year();
    let year = q.year.unwrap_or(current_year);
    if !(2000..=current_year).contains(&year) {
        return Err(ApiError::BadRequest(format!("Anno non valido: scegli tra il 2000 e il {current_year}")));
    }
    let db = &state.db;

    let all_holdings = holdings::Entity::find().filter(holdings::Column::AccountId.eq(account_id)).all(db).await?;
    let (securities, others): (Vec<_>, Vec<_>) = all_holdings.into_iter().partition(|h| h.kind == "security");
    let bank_accounts: Vec<holdings::Model> =
        others.into_iter().filter(|h| matches!(h.kind.as_str(), "cash" | "deposit")).collect();
    let instrument_ids: Vec<Uuid> = securities.iter().filter_map(|h| h.instrument_id).collect();
    let instruments: HashMap<Uuid, instruments::Model> = if instrument_ids.is_empty() {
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
    let mut txs_by_holding: HashMap<Uuid, Vec<transactions::Model>> = HashMap::new();
    for t in transactions::Entity::find().filter(transactions::Column::AccountId.eq(account_id)).all(db).await? {
        txs_by_holding.entry(t.holding_id).or_default().push(t);
    }
    let no_txs = Vec::new();
    let txs_of = |h: &holdings::Model| txs_by_holding.get(&h.id).unwrap_or(&no_txs);

    let instrument_of = |h: &holdings::Model| h.instrument_id.and_then(|i| instruments.get(&i));
    let regime_of =
        |h: &holdings::Model| instrument_of(h).map_or(TaxRegime::Standard, |i| TaxRegime::parse(&i.tax_regime));
    let class_of =
        |h: &holdings::Model| instrument_of(h).map_or(IncomeClass::Other, |i| IncomeClass::of_instrument(&i.kind));

    // Realized gains of the whole history (earlier years feed the loss carry-forward).
    let mut events = Vec::new();
    let mut realized_sells = Vec::new();
    for h in &securities {
        let txs = txs_of(h);
        if txs.is_empty() {
            continue;
        }
        let (_, replayed) = replay_holding(h, txs)?;
        let (regime, class) = (regime_of(h), class_of(h));
        for (t, r) in replayed {
            let Some(r) = r else { continue };
            events.push(GainEvent { year: t.trade_date.year(), regime, class, gain: r.gain });
            if t.trade_date.year() != year {
                continue;
            }
            realized_sells.push(RealizedSell {
                transaction_id: t.id,
                holding_id: h.id,
                name: h.name.clone(),
                trade_date: t.trade_date,
                regime,
                income_class: class,
                quantity: r.quantity,
                proceeds: money(r.proceeds),
                cost: money(r.cost),
                gain: money(r.gain),
            });
        }
    }
    realized_sells.sort_by_key(|s| (s.trade_date, s.transaction_id));
    let assessment = tax::assess(&events, year);

    // Stamp duty of the year, pro rata on the days held.
    let days_in_year = tax::days_in_year(year);
    let mut lines = Vec::new();
    let (mut securities_base, mut crypto_base) = (Decimal::ZERO, Decimal::ZERO);
    let (mut securities_duty, mut crypto_duty) = (Decimal::ZERO, Decimal::ZERO);
    for h in &securities {
        let price = h.instrument_id.and_then(|i| quotes.get(&i)).map(|q| q.price);
        let crypto = regime_of(h) == TaxRegime::Crypto;
        let rate = if crypto { tax::CRYPTO_STAMP_DUTY_PCT } else { tax::STAMP_DUTY_PCT };
        let Some((base, days)) = security_stamp_base(h, txs_of(h), price, year)? else { continue };
        let amount = tax::stamp_duty_pro_rata(base, rate, days, days_in_year);
        if crypto {
            crypto_base += base;
            crypto_duty += amount;
        } else {
            securities_base += base;
            securities_duty += amount;
        }
        lines.push(StampDutyLine {
            holding_id: h.id,
            name: h.name.clone(),
            kind: if crypto { "crypto" } else { "securities" },
            base,
            days,
            amount,
        });
    }
    let mut bank_duty = Decimal::ZERO;
    for h in &bank_accounts {
        let Some((average, days)) = bank_account_base(h, txs_of(h), year, today)? else { continue };
        let amount = tax::bank_account_stamp_duty(average, days, days_in_year);
        bank_duty += amount;
        lines.push(StampDutyLine {
            holding_id: h.id,
            name: h.name.clone(),
            kind: "bank_account",
            base: average,
            days,
            amount,
        });
    }
    let stamp = StampDuty {
        rate_pct: tax::STAMP_DUTY_PCT,
        securities_base: money(securities_base),
        securities: securities_duty,
        crypto_base: money(crypto_base),
        crypto: crypto_duty,
        crypto_label: tax::CRYPTO_STAMP_DUTY_LABEL,
        crypto_rate_pct: tax::CRYPTO_STAMP_DUTY_PCT,
        bank_accounts: bank_duty,
        bank_account_flat: tax::BANK_ACCOUNT_STAMP_DUTY,
        bank_account_threshold: tax::BANK_ACCOUNT_STAMP_THRESHOLD,
        days_in_year,
        amount: securities_duty + crypto_duty + bank_duty,
        lines,
    };

    // Current values: fund costs and unrealized gains.
    let mut unrealized: BTreeMap<TaxRegime, (Decimal, Decimal)> = BTreeMap::new();
    let mut fund_lines = Vec::new();
    let mut portfolio_value = Decimal::ZERO;
    for h in securities.iter().filter(|h| h.closed_at.is_none()) {
        let price = h.instrument_id.and_then(|i| quotes.get(&i)).map(|q| q.price);
        let value = holding_value(h, price);
        portfolio_value += value;
        if let Some(cost) = holding_cost(h) {
            add_gain(&mut unrealized, regime_of(h), value - cost);
        }
        if let Some(ter) = instrument_of(h).and_then(|i| i.ter_pct) {
            fund_lines.push(FundCostLine {
                holding_id: h.id,
                name: h.name.clone(),
                value,
                ter_pct: ter,
                amount: tax::fund_cost(value, ter),
            });
        }
    }
    let fund_value: Decimal = fund_lines.iter().map(|l| l.value).sum();
    let fund_amount: Decimal = fund_lines.iter().map(|l| l.amount).sum();
    let weighted_ter: Decimal = fund_lines.iter().map(|l| l.value * l.ter_pct).sum::<Decimal>();
    let fund_costs = FundCosts {
        amount: fund_amount,
        weighted_ter_pct: if fund_value.is_zero() { Decimal::ZERO } else { (weighted_ter / fund_value).round_dp(2) },
        lines: fund_lines,
    };

    let realized = realized_section(&assessment);
    let unrealized = section(&unrealized, current_year);
    let annual_costs = stamp.amount + fund_costs.amount;
    let totals = TaxTotals {
        portfolio_value: money(portfolio_value),
        annual_costs,
        annual_costs_pct: pct(share_pct(annual_costs, portfolio_value)),
        realized_tax: realized.total_tax,
        unrealized_tax: unrealized.total_tax,
    };
    let income = IncomeSummary {
        capital_gains: assessment.capital_gains,
        capital_tax: assessment.capital_tax,
        other_gains: assessment.other_gains,
        losses: assessment.losses,
        same_year_offset: assessment.same_year_offset,
        carried_forward_used: assessment.carried_forward_used,
        other_taxable: assessment.other_taxable,
        other_tax: assessment.other_tax,
    };
    let loss_carry_forward = LossCarryForward {
        years: tax::LOSS_CARRY_FORWARD_YEARS,
        new_this_year: assessment.new_carry_forward,
        used_this_year: assessment.carried_forward_used,
        available_next_year: assessment.available_next_year,
        pools: assessment.pools,
    };
    Ok(Json(TaxReport {
        year,
        stamp_duty: stamp,
        fund_costs,
        realized,
        realized_sells,
        income,
        losses_carried_forward: loss_carry_forward.available_next_year,
        loss_carry_forward,
        unrealized,
        totals,
        notes: vec![
            "Stime indicative sulle regole italiane 2026: crypto al 33%, titoli di Stato al 12,5%, il resto al 26%.",
            "Bollo 0,20% (IC-CRIPTO per le crypto) pro rata sui giorni di detenzione nell'anno, sul valore a fine anno \
             stimato con le quotazioni attuali; per l'anno in corso le posizioni aperte si considerano tenute fino al 31/12.",
            "Conti correnti e depositi: bollo fisso di 34,20 € se la giacenza media supera 5.000 €; la giacenza media è \
             stimata dai saldi dei movimenti registrati.",
            "ETF e fondi: redditi di capitale, tassati senza compensazioni. Azioni, obbligazioni, ETC e crypto: redditi \
             diversi. Le minusvalenze (anche da ETF) compensano solo redditi diversi e si riportano per 4 anni.",
            "Plusvalenze latenti stimate per classe, senza minusvalenze pregresse.",
            "Non sostituiscono un commercialista.",
        ],
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal::dec;

    #[test]
    fn classes_net_gains_and_losses_separately() {
        let mut map = BTreeMap::new();
        add_gain(&mut map, TaxRegime::Standard, dec!(1200));
        add_gain(&mut map, TaxRegime::Standard, dec!(-180));
        add_gain(&mut map, TaxRegime::Crypto, dec!(180));
        let s = section(&map, 2026);
        assert_eq!(s.lines.len(), 2);
        assert_eq!(s.lines[0].net, dec!(1020));
        assert_eq!(s.lines[0].tax, dec!(265.20));
        assert_eq!(s.lines[1].regime, TaxRegime::Crypto);
        assert_eq!(s.lines[1].tax, dec!(59.40));
        assert_eq!(s.total_tax, dec!(324.60));
    }
}
