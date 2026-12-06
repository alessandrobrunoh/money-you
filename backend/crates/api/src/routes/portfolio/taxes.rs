//! Taxes and costs (5.4), computed on every read and never stored. Indicative estimates on 2026 Italian rules:
//!
//! - stamp duty: 0.20% of the current value of securities and crypto (no pro rata temporis, no €34.20 flat duty
//!   on bank accounts)
//! - realized gains: sells of the year replayed at average cost, netted per tax class, at 26% / 12.5% / 33%
//!   (losses carried forward are not tracked)
//! - "if you sold everything today": unrealized gains of open securities at the same rates
//! - fund costs: `value × TER`, already inside the NAV

use std::collections::{BTreeMap, HashMap};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
use chrono::{Datelike, NaiveDate, Utc};
use entity::{holdings, instruments, transactions};
use rust_decimal::Decimal;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{Access, ctx, transactions::replay_holding};
use crate::{
    auth::AuthUser,
    domain::{
        tax::{self, TaxRegime},
        valuation::{holding_cost, holding_value, money, pct, share_pct},
    },
    error::{ApiError, ApiResult},
    routes::catalog::quotes_for,
    state::AppState,
};

pub fn router() -> Router<AppState> {
    Router::new().route("/accounts/{account_id}/taxes", get(taxes))
}

#[derive(Debug, Deserialize)]
pub struct TaxQuery {
    pub year: Option<i32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GainLine {
    pub regime: TaxRegime,
    pub label: &'static str,
    pub rate_pct: Decimal,
    pub gains: Decimal,
    pub losses: Decimal,
    pub net: Decimal,
    pub tax: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GainSection {
    pub lines: Vec<GainLine>,
    pub total_tax: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RealizedSell {
    pub transaction_id: Uuid,
    pub holding_id: Uuid,
    pub name: String,
    pub trade_date: NaiveDate,
    pub regime: TaxRegime,
    pub quantity: Decimal,
    pub proceeds: Decimal,
    pub cost: Decimal,
    pub gain: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StampDuty {
    pub rate_pct: Decimal,
    /// Securities other than crypto ("Bollo / IVAFE").
    pub securities_base: Decimal,
    pub securities: Decimal,
    pub crypto_base: Decimal,
    pub crypto: Decimal,
    pub amount: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FundCostLine {
    pub holding_id: Uuid,
    pub name: String,
    pub value: Decimal,
    pub ter_pct: Decimal,
    pub amount: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FundCosts {
    pub amount: Decimal,
    /// TER weighted on the value of the funds that have one.
    pub weighted_ter_pct: Decimal,
    pub lines: Vec<FundCostLine>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxTotals {
    pub portfolio_value: Decimal,
    pub annual_costs: Decimal,
    pub annual_costs_pct: Decimal,
    pub realized_tax: Decimal,
    pub unrealized_tax: Decimal,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxReport {
    pub year: i32,
    pub stamp_duty: StampDuty,
    pub fund_costs: FundCosts,
    pub realized: GainSection,
    pub realized_sells: Vec<RealizedSell>,
    /// "Se vendessi tutto oggi".
    pub unrealized: GainSection,
    pub totals: TaxTotals,
    pub notes: Vec<&'static str>,
}

/// Gains and losses per tax class, then tax on each class's net gain.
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
                tax: tax::tax_on_gain(net, rate),
            }
        })
        .collect();
    let total_tax = lines.iter().map(|l| l.tax).sum();
    GainSection { lines, total_tax }
}

fn add_gain(map: &mut BTreeMap<TaxRegime, (Decimal, Decimal)>, regime: TaxRegime, gain: Decimal) {
    let e = map.entry(regime).or_default();
    if gain >= Decimal::ZERO {
        e.0 += gain;
    } else {
        e.1 -= gain;
    }
}

async fn taxes(
    State(state): State<AppState>,
    user: AuthUser,
    Path(account_id): Path<Uuid>,
    Query(q): Query<TaxQuery>,
) -> ApiResult<Json<TaxReport>> {
    ctx(&state, &user, account_id, Access::Amounts).await?;
    let current_year = Utc::now().year();
    let year = q.year.unwrap_or(current_year);
    if !(2000..=current_year).contains(&year) {
        return Err(ApiError::BadRequest(format!(
            "year must be between 2000 and {current_year}"
        )));
    }
    let db = &state.db;

    let securities = holdings::Entity::find()
        .filter(holdings::Column::AccountId.eq(account_id))
        .filter(holdings::Column::Kind.eq("security"))
        .all(db)
        .await?;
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
    if !securities.is_empty() {
        let txs = transactions::Entity::find()
            .filter(transactions::Column::AccountId.eq(account_id))
            .filter(
                transactions::Column::HoldingId
                    .is_in(securities.iter().map(|h| h.id).collect::<Vec<_>>()),
            )
            .all(db)
            .await?;
        for t in txs {
            txs_by_holding.entry(t.holding_id).or_default().push(t);
        }
    }

    let regime_of = |h: &holdings::Model| {
        h.instrument_id
            .and_then(|i| instruments.get(&i))
            .map_or(TaxRegime::Standard, |i| TaxRegime::parse(&i.tax_regime))
    };

    // Realized gains of the year.
    let mut realized: BTreeMap<TaxRegime, (Decimal, Decimal)> = BTreeMap::new();
    let mut realized_sells = Vec::new();
    for h in &securities {
        let Some(txs) = txs_by_holding.get(&h.id) else {
            continue;
        };
        let (_, replayed) = replay_holding(h, txs)?;
        let regime = regime_of(h);
        for (t, r) in replayed {
            let Some(r) = r else { continue };
            if t.trade_date.year() != year {
                continue;
            }
            add_gain(&mut realized, regime, r.gain);
            realized_sells.push(RealizedSell {
                transaction_id: t.id,
                holding_id: h.id,
                name: h.name.clone(),
                trade_date: t.trade_date,
                regime,
                quantity: r.quantity,
                proceeds: money(r.proceeds),
                cost: money(r.cost),
                gain: money(r.gain),
            });
        }
    }
    realized_sells.sort_by_key(|s| (s.trade_date, s.transaction_id));

    // Current values: stamp duty, fund costs, unrealized gains.
    let mut unrealized: BTreeMap<TaxRegime, (Decimal, Decimal)> = BTreeMap::new();
    let (mut securities_base, mut crypto_base) = (Decimal::ZERO, Decimal::ZERO);
    let mut fund_lines = Vec::new();
    let mut portfolio_value = Decimal::ZERO;
    for h in securities.iter().filter(|h| h.closed_at.is_none()) {
        let price = h
            .instrument_id
            .and_then(|i| quotes.get(&i))
            .map(|q| q.price);
        let value = holding_value(h, price);
        portfolio_value += value;
        let regime = regime_of(h);
        if regime == TaxRegime::Crypto {
            crypto_base += value;
        } else {
            securities_base += value;
        }
        if let Some(cost) = holding_cost(h) {
            add_gain(&mut unrealized, regime, value - cost);
        }
        if let Some(ter) = h
            .instrument_id
            .and_then(|i| instruments.get(&i))
            .and_then(|i| i.ter_pct)
        {
            fund_lines.push(FundCostLine {
                holding_id: h.id,
                name: h.name.clone(),
                value,
                ter_pct: ter,
                amount: tax::fund_cost(value, ter),
            });
        }
    }
    let stamp = StampDuty {
        rate_pct: tax::STAMP_DUTY_PCT,
        securities_base: money(securities_base),
        securities: tax::stamp_duty(securities_base),
        crypto_base: money(crypto_base),
        crypto: tax::stamp_duty(crypto_base),
        amount: tax::stamp_duty(securities_base) + tax::stamp_duty(crypto_base),
    };
    let fund_value: Decimal = fund_lines.iter().map(|l| l.value).sum();
    let fund_amount: Decimal = fund_lines.iter().map(|l| l.amount).sum();
    let weighted_ter: Decimal = fund_lines
        .iter()
        .map(|l| l.value * l.ter_pct)
        .sum::<Decimal>();
    let fund_costs = FundCosts {
        amount: fund_amount,
        weighted_ter_pct: if fund_value.is_zero() {
            Decimal::ZERO
        } else {
            (weighted_ter / fund_value).round_dp(2)
        },
        lines: fund_lines,
    };

    let realized = section(&realized, year);
    let unrealized = section(&unrealized, current_year);
    let annual_costs = stamp.amount + fund_costs.amount;
    let totals = TaxTotals {
        portfolio_value: money(portfolio_value),
        annual_costs,
        annual_costs_pct: pct(share_pct(annual_costs, portfolio_value)),
        realized_tax: realized.total_tax,
        unrealized_tax: unrealized.total_tax,
    };
    Ok(Json(TaxReport {
        year,
        stamp_duty: stamp,
        fund_costs,
        realized,
        realized_sells,
        unrealized,
        totals,
        notes: vec![
            "Stime indicative sulle regole italiane 2026: crypto al 33%, titoli di Stato al 12,5%, il resto al 26%.",
            "Bollo calcolato sul valore attuale, senza pro rata temporis; esclusi i conti correnti.",
            "Minusvalenze compensate solo nello stesso anno e nella stessa classe; riporti non considerati.",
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
