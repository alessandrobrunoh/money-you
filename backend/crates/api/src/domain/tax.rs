//! Italian tax and cost rules used for estimates (docs/features/05-budget-costi-tasse.md, 5.4), 2026 rules.
//!
//! Everything here is an indicative estimate, never stored: rates are named constants so a rule change is
//! a one-line edit with a test next to it.
//!
//! - **Stamp duty** on financial products: 0.20% a year of the end-of-period value, pro rata temporis on the days
//!   the position was held in the year ([`stamp_duty_pro_rata`]). Crypto-assets pay the same 0.20% as "IC-CRIPTO".
//! - **Bank accounts**: a flat €34.20 a year (pro rata on the days the account was open) when the average balance
//!   of the year exceeds €5,000 ([`bank_account_stamp_duty`]).
//! - **Gains** ([`assess`]): ETF and fund (OICR) gains are *redditi di capitale*, taxed in full and never offset;
//!   gains on stocks, bonds, ETCs and crypto are *redditi diversi*. Every loss (ETF losses included, which are
//!   *redditi diversi*) first offsets the same year's *redditi diversi*, then is carried forward for
//!   [`LOSS_CARRY_FORWARD_YEARS`] years against future *redditi diversi* only, oldest first. Government bond gains
//!   and losses count at [`GOVERNMENT_BOND_TAXABLE_SHARE`] (which is what makes their rate 12.5%).

use std::collections::BTreeMap;

use chrono::NaiveDate;
use rust_decimal::{Decimal, dec};
use serde::Serialize;

use crate::domain::valuation::money;

/// Imposta di bollo on financial products (securities and crypto): 0.20% a year of the value.
pub const STAMP_DUTY_PCT: Decimal = dec!(0.20);
/// Imposta sul valore delle cripto-attività (IC-CRIPTO), 0.20% a year like the stamp duty.
pub const CRYPTO_STAMP_DUTY_PCT: Decimal = dec!(0.20);
pub const CRYPTO_STAMP_DUTY_LABEL: &str = "IC-CRIPTO";
/// Flat stamp duty on a bank current account for a whole year.
pub const BANK_ACCOUNT_STAMP_DUTY: Decimal = dec!(34.20);
/// The flat duty is due only when the year's average balance is above this.
pub const BANK_ACCOUNT_STAMP_THRESHOLD: Decimal = dec!(5000);
/// Losses can offset *redditi diversi* of the following years, up to this many.
pub const LOSS_CARRY_FORWARD_YEARS: i32 = 4;
/// Government bond gains and losses enter the taxable base at 48.08% (26% × 48.08% = 12.5%).
pub const GOVERNMENT_BOND_TAXABLE_SHARE: Decimal = dec!(0.4808);
/// Capital gains on shares, ETFs, funds and corporate bonds.
pub const STANDARD_RATE_PCT: Decimal = dec!(26);
/// Capital gains on government bonds (Italian and white-list states).
pub const GOVERNMENT_BOND_RATE_PCT: Decimal = dec!(12.5);
/// Crypto gains from 2026 on (Legge di bilancio 2025), with no exemption threshold.
pub const CRYPTO_RATE_PCT_FROM_2026: Decimal = dec!(33);
/// Crypto gains in 2025 (the €2,000 exemption was already abolished).
pub const CRYPTO_RATE_PCT_UNTIL_2025: Decimal = dec!(26);
/// First tax year with the 33% crypto rate.
pub const CRYPTO_33_FROM_YEAR: i32 = 2026;

/// `instruments.tax_regime`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TaxRegime {
    Standard,
    GovernmentBond,
    Crypto,
}

impl TaxRegime {
    pub const ALL: [TaxRegime; 3] = [Self::Standard, Self::GovernmentBond, Self::Crypto];

    /// Unknown values fall back to the standard regime.
    pub fn parse(s: &str) -> Self {
        match s {
            "government_bond" => Self::GovernmentBond,
            "crypto" => Self::Crypto,
            _ => Self::Standard,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Standard => "ETF, azioni e fondi",
            Self::GovernmentBond => "Titoli di Stato",
            Self::Crypto => "Crypto",
        }
    }
}

/// Capital gains rate in percent for gains realized in `year`.
pub fn capital_gains_rate_pct(regime: TaxRegime, year: i32) -> Decimal {
    match regime {
        TaxRegime::Standard => STANDARD_RATE_PCT,
        TaxRegime::GovernmentBond => GOVERNMENT_BOND_RATE_PCT,
        TaxRegime::Crypto if year >= CRYPTO_33_FROM_YEAR => CRYPTO_RATE_PCT_FROM_2026,
        TaxRegime::Crypto => CRYPTO_RATE_PCT_UNTIL_2025,
    }
}

/// Tax due on a net gain (gains minus losses of the same class). Net losses owe nothing.
pub fn tax_on_gain(net_gain: Decimal, rate_pct: Decimal) -> Decimal {
    money(net_gain.max(Decimal::ZERO) * rate_pct / Decimal::ONE_HUNDRED)
}

/// Yearly stamp duty on `value` (no pro rata temporis).
pub fn stamp_duty(value: Decimal) -> Decimal {
    money(value.max(Decimal::ZERO) * STAMP_DUTY_PCT / Decimal::ONE_HUNDRED)
}

/// Yearly fund cost: `value × TER`. Already inside the NAV, never charged separately.
pub fn fund_cost(value: Decimal, ter_pct: Decimal) -> Decimal {
    money(value.max(Decimal::ZERO) * ter_pct / Decimal::ONE_HUNDRED)
}

// ---------- pro rata temporis ----------

pub fn year_start(year: i32) -> NaiveDate {
    NaiveDate::from_ymd_opt(year, 1, 1).unwrap_or(NaiveDate::MIN)
}

pub fn year_end(year: i32) -> NaiveDate {
    NaiveDate::from_ymd_opt(year, 12, 31).unwrap_or(NaiveDate::MAX)
}

/// 365 or 366.
pub fn days_in_year(year: i32) -> i64 {
    (year_end(year) - year_start(year)).num_days() + 1
}

/// `value × rate × days_held / days_in_year`: the stamp duty of a position held part of the year.
pub fn stamp_duty_pro_rata(value: Decimal, rate_pct: Decimal, days_held: i64, days_in_year: i64) -> Decimal {
    if days_held <= 0 || days_in_year <= 0 {
        return Decimal::ZERO;
    }
    let share = Decimal::from(days_held.min(days_in_year)) / Decimal::from(days_in_year);
    money(value.max(Decimal::ZERO) * rate_pct / Decimal::ONE_HUNDRED * share)
}

/// Flat bank-account duty: €34.20 × days open / days in the year, only when the average balance is above €5,000.
pub fn bank_account_stamp_duty(average_balance: Decimal, days_open: i64, days_in_year: i64) -> Decimal {
    if average_balance <= BANK_ACCOUNT_STAMP_THRESHOLD || days_open <= 0 || days_in_year <= 0 {
        return Decimal::ZERO;
    }
    money(BANK_ACCOUNT_STAMP_DUTY * Decimal::from(days_open.min(days_in_year)) / Decimal::from(days_in_year))
}

/// Constant segments of a step function: each change `(day, value)` holds until the next change (exclusive).
/// Changes must be in date order; several on one day keep the last. Before the first change the value is zero.
fn segments(changes: &[(NaiveDate, Decimal)], from: NaiveDate, to: NaiveDate) -> Vec<(i64, Decimal)> {
    let Some(end) = to.succ_opt() else { return Vec::new() };
    let mut out = Vec::new();
    for (i, (day, value)) in changes.iter().enumerate() {
        let next = changes.get(i + 1).map_or(end, |(d, _)| (*d).min(end));
        let start = (*day).max(from);
        if next > start {
            out.push(((next - start).num_days(), *value));
        }
    }
    out
}

/// Days in `[from, to]` on which the value (e.g. a quantity) was positive.
pub fn held_days(changes: &[(NaiveDate, Decimal)], from: NaiveDate, to: NaiveDate) -> i64 {
    segments(changes, from, to).iter().filter(|(_, v)| *v > Decimal::ZERO).map(|(d, _)| d).sum()
}

/// Time-weighted average of the value over `[from, to]` (days before the first change count as zero).
pub fn average_balance(changes: &[(NaiveDate, Decimal)], from: NaiveDate, to: NaiveDate) -> Decimal {
    let days = (to - from).num_days() + 1;
    if days <= 0 {
        return Decimal::ZERO;
    }
    let total: Decimal = segments(changes, from, to).iter().map(|(d, v)| Decimal::from(*d) * *v).sum();
    total / Decimal::from(days)
}

/// The value in force on `day`.
pub fn value_on(changes: &[(NaiveDate, Decimal)], day: NaiveDate) -> Decimal {
    changes.iter().take_while(|(d, _)| *d <= day).last().map_or(Decimal::ZERO, |(_, v)| *v)
}

// ---------- gains: redditi di capitale vs redditi diversi ----------

/// Italian income class of a gain.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, utoipa::ToSchema)]
#[schema(as = TaxIncomeClass)]
pub enum IncomeClass {
    /// ETF and funds (OICR): taxed in full, cannot absorb losses.
    #[serde(rename = "redditi_capitale")]
    Capital,
    /// Stocks, bonds, ETCs, crypto (and every loss).
    #[serde(rename = "redditi_diversi")]
    Other,
}

impl IncomeClass {
    /// From `instruments.kind`: `etf` and `fund` are OICR.
    pub fn of_instrument(kind: &str) -> Self {
        match kind {
            "etf" | "fund" => Self::Capital,
            _ => Self::Other,
        }
    }
}

/// How much of a gain or loss enters the taxable base.
pub fn taxable_share(regime: TaxRegime) -> Decimal {
    match regime {
        TaxRegime::GovernmentBond => GOVERNMENT_BOND_TAXABLE_SHARE,
        _ => Decimal::ONE,
    }
}

/// A realized gain (negative = loss).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GainEvent {
    pub year: i32,
    pub regime: TaxRegime,
    pub class: IncomeClass,
    pub gain: Decimal,
}

/// Tax of one regime in the assessed year.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegimeTax {
    pub regime: TaxRegime,
    pub rate_pct: Decimal,
    /// Σ positive gains (both classes).
    pub gains: Decimal,
    /// Σ losses, as a positive number.
    pub losses: Decimal,
    pub capital_gains: Decimal,
    pub other_gains: Decimal,
    /// *Redditi diversi* of this regime cancelled by losses (same year or carried forward).
    pub offset: Decimal,
    /// Losses of previous years taken from the pools for this regime (taxable base).
    pub carried_losses_used: Decimal,
    /// *Redditi diversi* left to tax.
    pub other_taxable: Decimal,
    pub tax: Decimal,
}

/// Losses of one year and how they were used up to the assessed year.
#[derive(Debug, Clone, PartialEq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaxLossPool)]
pub struct LossPool {
    /// Year the losses were realized.
    pub year: i32,
    /// Losses left after offsetting that year's own *redditi diversi* (taxable base).
    pub amount: Decimal,
    /// Used in the following years, up to and including the assessed one.
    pub used: Decimal,
    pub used_this_year: Decimal,
    pub remaining: Decimal,
    /// Last day it can be used: 31 December of `year + 4`.
    pub expires_on: NaiveDate,
    pub expires_this_year: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YearAssessment {
    pub year: i32,
    pub regimes: Vec<RegimeTax>,
    /// *Redditi di capitale* (ETF and funds) and their tax.
    pub capital_gains: Decimal,
    pub capital_tax: Decimal,
    /// *Redditi diversi* before offsets.
    pub other_gains: Decimal,
    /// Losses of the year (taxable base).
    pub losses: Decimal,
    /// Losses of the year used against the same year's *redditi diversi*.
    pub same_year_offset: Decimal,
    /// Losses of previous years used this year.
    pub carried_forward_used: Decimal,
    pub other_taxable: Decimal,
    pub other_tax: Decimal,
    /// Losses of this year left for the next four.
    pub new_carry_forward: Decimal,
    /// Losses still usable after this year.
    pub available_next_year: Decimal,
    /// Pools of the years still relevant (`year − 4 ..= year`).
    pub pools: Vec<LossPool>,
    pub total_tax: Decimal,
}

struct Pool {
    year: i32,
    amount: Decimal,
    remaining: Decimal,
    used: Decimal,
    used_in_target: Decimal,
}

#[derive(Default)]
struct RegimeAcc {
    gains: Decimal,
    losses: Decimal,
    capital: Decimal,
    other: Decimal,
}

/// Assess `year` from every realized gain of the account's history: earlier years only build the loss pools.
/// Gains of the year are offset in decreasing rate order (the estimate most favourable to the taxpayer).
pub fn assess(events: &[GainEvent], year: i32) -> YearAssessment {
    let first = events.iter().map(|e| e.year).min().unwrap_or(year).min(year);
    let mut pools: Vec<Pool> = Vec::new();
    let mut result = None;
    for y in first..=year {
        let mut acc: BTreeMap<TaxRegime, RegimeAcc> = BTreeMap::new();
        let mut year_losses = Decimal::ZERO;
        for e in events.iter().filter(|e| e.year == y) {
            let a = acc.entry(e.regime).or_default();
            if e.gain >= Decimal::ZERO {
                a.gains += e.gain;
                match e.class {
                    IncomeClass::Capital => a.capital += e.gain,
                    IncomeClass::Other => a.other += e.gain,
                }
            } else {
                a.losses -= e.gain;
                year_losses -= e.gain * taxable_share(e.regime);
            }
        }
        let mut order: Vec<TaxRegime> = acc.keys().copied().collect();
        order.sort_by(|a, b| capital_gains_rate_pct(*b, y).cmp(&capital_gains_rate_pct(*a, y)).then(a.cmp(b)));

        let mut same_left = year_losses;
        let mut carried_used = Decimal::ZERO;
        let mut regimes = Vec::new();
        for regime in order {
            let a = &acc[&regime];
            let share = taxable_share(regime);
            let mut base = a.other * share;
            let from_same = same_left.min(base);
            same_left -= from_same;
            base -= from_same;
            let mut regime_carried = Decimal::ZERO;
            for pool in pools.iter_mut().filter(|p| p.year < y && y <= p.year + LOSS_CARRY_FORWARD_YEARS) {
                if base <= Decimal::ZERO {
                    break;
                }
                let used = pool.remaining.min(base);
                pool.remaining -= used;
                pool.used += used;
                if y == year {
                    pool.used_in_target += used;
                }
                base -= used;
                carried_used += used;
                regime_carried += used;
            }
            let rate = capital_gains_rate_pct(regime, y);
            let other_taxable = base / share;
            let tax = tax_on_gain(a.capital, rate) + tax_on_gain(other_taxable, rate);
            regimes.push(RegimeTax {
                regime,
                rate_pct: rate,
                gains: money(a.gains),
                losses: money(a.losses),
                capital_gains: money(a.capital),
                other_gains: money(a.other),
                offset: money(a.other - other_taxable),
                carried_losses_used: money(regime_carried),
                other_taxable: money(other_taxable),
                tax,
            });
        }
        let same_year_offset = year_losses - same_left;
        if same_left > Decimal::ZERO {
            pools.push(Pool {
                year: y,
                amount: same_left,
                remaining: same_left,
                used: Decimal::ZERO,
                used_in_target: Decimal::ZERO,
            });
        }
        if y == year {
            regimes.sort_by_key(|r| r.regime);
            let capital_gains: Decimal = acc.values().map(|a| a.capital).sum();
            let capital_tax: Decimal =
                acc.iter().map(|(r, a)| tax_on_gain(a.capital, capital_gains_rate_pct(*r, y))).sum();
            let total_tax: Decimal = regimes.iter().map(|r| r.tax).sum();
            let relevant: Vec<LossPool> = pools
                .iter()
                .filter(|p| p.year >= year - LOSS_CARRY_FORWARD_YEARS)
                .map(|p| LossPool {
                    year: p.year,
                    amount: money(p.amount),
                    used: money(p.used),
                    used_this_year: money(p.used_in_target),
                    remaining: money(p.remaining),
                    expires_on: year_end(p.year + LOSS_CARRY_FORWARD_YEARS),
                    expires_this_year: p.year + LOSS_CARRY_FORWARD_YEARS == year,
                })
                .collect();
            result = Some(YearAssessment {
                year,
                capital_gains: money(capital_gains),
                capital_tax,
                other_gains: money(acc.values().map(|a| a.other).sum()),
                losses: money(year_losses),
                same_year_offset: money(same_year_offset),
                carried_forward_used: money(carried_used),
                other_taxable: money(regimes.iter().map(|r| r.other_taxable).sum()),
                other_tax: total_tax - capital_tax,
                new_carry_forward: money(same_left),
                available_next_year: money(relevant.iter().filter(|p| !p.expires_this_year).map(|p| p.remaining).sum()),
                pools: relevant,
                regimes,
                total_tax,
            });
        }
    }
    result.unwrap_or_else(|| YearAssessment {
        year,
        regimes: Vec::new(),
        capital_gains: Decimal::ZERO,
        capital_tax: Decimal::ZERO,
        other_gains: Decimal::ZERO,
        losses: Decimal::ZERO,
        same_year_offset: Decimal::ZERO,
        carried_forward_used: Decimal::ZERO,
        other_taxable: Decimal::ZERO,
        other_tax: Decimal::ZERO,
        new_carry_forward: Decimal::ZERO,
        available_next_year: Decimal::ZERO,
        pools: Vec::new(),
        total_tax: Decimal::ZERO,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rates_by_regime_and_year() {
        assert_eq!(capital_gains_rate_pct(TaxRegime::Standard, 2026), dec!(26));
        assert_eq!(capital_gains_rate_pct(TaxRegime::GovernmentBond, 2026), dec!(12.5));
        assert_eq!(capital_gains_rate_pct(TaxRegime::Crypto, 2026), dec!(33));
        assert_eq!(capital_gains_rate_pct(TaxRegime::Crypto, 2027), dec!(33));
        assert_eq!(capital_gains_rate_pct(TaxRegime::Crypto, 2025), dec!(26));
    }

    #[test]
    fn tax_matches_the_mockup_and_ignores_losses() {
        // 5.4: guadagno € 1.020 al 26% = 265,2; € 180 al 33% = 59,4.
        assert_eq!(tax_on_gain(dec!(1020), STANDARD_RATE_PCT), dec!(265.20));
        assert_eq!(tax_on_gain(dec!(180), CRYPTO_RATE_PCT_FROM_2026), dec!(59.40));
        assert_eq!(tax_on_gain(dec!(-500), STANDARD_RATE_PCT), Decimal::ZERO);
    }

    #[test]
    fn stamp_duty_and_fund_costs() {
        assert_eq!(stamp_duty(dec!(12480)), dec!(24.96));
        assert_eq!(stamp_duty(dec!(-10)), Decimal::ZERO);
        // 10.000 € at TER 0,19% = 19 € a year.
        assert_eq!(fund_cost(dec!(10000), dec!(0.19)), dec!(19));
    }

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    fn ev(year: i32, regime: TaxRegime, class: IncomeClass, gain: Decimal) -> GainEvent {
        GainEvent { year, regime, class, gain }
    }

    #[test]
    fn days_held_count_only_positive_stretches() {
        let (from, to) = (year_start(2026), year_end(2026));
        assert_eq!(days_in_year(2026), 365);
        assert_eq!(days_in_year(2028), 366);
        // Bought on 1 July and kept: 1 Jul – 31 Dec = 184 days.
        let kept = [(d(2026, 7, 1), dec!(10))];
        assert_eq!(held_days(&kept, from, to), 184);
        // Sold everything on 1 October: 1 Jul – 30 Sep = 92 days.
        let sold = [(d(2026, 7, 1), dec!(10)), (d(2026, 10, 1), dec!(0))];
        assert_eq!(held_days(&sold, from, to), 92);
        // Held since before the year: the whole year; several changes on one day keep the last.
        let old = [(d(2024, 3, 1), dec!(5)), (d(2026, 2, 1), dec!(0)), (d(2026, 2, 1), dec!(3))];
        assert_eq!(held_days(&old, from, to), 365);
        assert_eq!(value_on(&old, d(2026, 6, 1)), dec!(3));
        assert_eq!(value_on(&old, d(2020, 6, 1)), Decimal::ZERO);
    }

    #[test]
    fn stamp_duty_is_pro_rata_temporis() {
        // 10.000 € held 184 days: 20 € × 184 / 365 = 10,08.
        assert_eq!(stamp_duty_pro_rata(dec!(10000), STAMP_DUTY_PCT, 184, 365), dec!(10.08));
        assert_eq!(stamp_duty_pro_rata(dec!(10000), STAMP_DUTY_PCT, 365, 365), dec!(20));
        assert_eq!(stamp_duty_pro_rata(dec!(10000), CRYPTO_STAMP_DUTY_PCT, 0, 365), Decimal::ZERO);
        assert_eq!(stamp_duty_pro_rata(dec!(10000), STAMP_DUTY_PCT, 400, 365), dec!(20));
    }

    #[test]
    fn bank_account_flat_duty_above_the_average_threshold() {
        let (from, to) = (year_start(2026), year_end(2026));
        // 4.000 € until June, 10.000 € from 1 July: (4000 × 181 + 10000 × 184) / 365 = 7.024,66.
        let changes = [(d(2026, 1, 1), dec!(4000)), (d(2026, 7, 1), dec!(10000))];
        let avg = average_balance(&changes, from, to);
        assert_eq!(money(avg), dec!(7024.66));
        assert_eq!(bank_account_stamp_duty(avg, 365, 365), dec!(34.20));
        assert_eq!(bank_account_stamp_duty(dec!(5000), 365, 365), Decimal::ZERO);
        assert_eq!(bank_account_stamp_duty(dec!(4999.99), 365, 365), Decimal::ZERO);
        // Opened on 2 July: 34,20 × 183 / 365 = 17,15.
        assert_eq!(bank_account_stamp_duty(dec!(6000), 183, 365), dec!(17.15));
    }

    #[test]
    fn etf_gains_are_capital_income_and_absorb_no_losses() {
        use IncomeClass::*;
        assert_eq!(IncomeClass::of_instrument("etf"), Capital);
        assert_eq!(IncomeClass::of_instrument("fund"), Capital);
        for kind in ["stock", "bond", "etc", "crypto"] {
            assert_eq!(IncomeClass::of_instrument(kind), Other);
        }
        // ETF gain 500 and a stock loss 500 in the same year: the ETF pays 130, the loss is carried forward.
        let a = assess(
            &[ev(2026, TaxRegime::Standard, Capital, dec!(500)), ev(2026, TaxRegime::Standard, Other, dec!(-500))],
            2026,
        );
        assert_eq!(a.capital_tax, dec!(130));
        assert_eq!(a.total_tax, dec!(130));
        assert_eq!(a.new_carry_forward, dec!(500));
        assert_eq!(a.pools.len(), 1);
        assert_eq!(a.pools[0].expires_on, d(2030, 12, 31));
        // An ETF loss is a redditi diversi loss: it offsets a stock gain.
        let b = assess(
            &[ev(2026, TaxRegime::Standard, Capital, dec!(-200)), ev(2026, TaxRegime::Standard, Other, dec!(500))],
            2026,
        );
        assert_eq!(b.same_year_offset, dec!(200));
        assert_eq!(b.other_taxable, dec!(300));
        assert_eq!(b.total_tax, dec!(78));
    }

    #[test]
    fn losses_carry_forward_four_years_against_redditi_diversi_only() {
        use IncomeClass::*;
        let events = [
            ev(2024, TaxRegime::Standard, Other, dec!(-1000)),
            ev(2025, TaxRegime::Standard, Capital, dec!(500)),
            ev(2025, TaxRegime::Standard, Other, dec!(300)),
            ev(2026, TaxRegime::Crypto, Other, dec!(900)),
        ];
        // 2025: the ETF gain is taxed (130), the stock gain uses 300 of the 2024 losses.
        let y25 = assess(&events, 2025);
        assert_eq!(y25.total_tax, dec!(130));
        assert_eq!(y25.carried_forward_used, dec!(300));
        assert_eq!(y25.pools[0].remaining, dec!(700));
        assert_eq!(y25.available_next_year, dec!(700));
        // 2026: crypto 900 − 700 left = 200 at 33%.
        let y26 = assess(&events, 2026);
        assert_eq!(y26.carried_forward_used, dec!(700));
        assert_eq!(y26.other_taxable, dec!(200));
        assert_eq!(y26.total_tax, dec!(66));
        assert_eq!(y26.regimes[0].carried_losses_used, dec!(700));
        let pool = &y26.pools[0];
        assert_eq!((pool.year, pool.amount, pool.used, pool.used_this_year), (2024, dec!(1000), dec!(1000), dec!(700)));
        assert_eq!(pool.remaining, Decimal::ZERO);

        // A 2020 loss expired at the end of 2024.
        let expired = assess(
            &[ev(2020, TaxRegime::Standard, Other, dec!(-1000)), ev(2025, TaxRegime::Standard, Other, dec!(500))],
            2025,
        );
        assert_eq!(expired.carried_forward_used, Decimal::ZERO);
        assert_eq!(expired.total_tax, dec!(130));
        assert!(expired.pools.is_empty());
        // In its last year a pool is flagged and not counted as available next year.
        let last = assess(&[ev(2022, TaxRegime::Standard, Other, dec!(-100))], 2026);
        assert!(last.pools[0].expires_this_year);
        assert_eq!(last.available_next_year, Decimal::ZERO);
    }

    #[test]
    fn government_bonds_count_at_48_percent_and_higher_rates_are_offset_first() {
        use IncomeClass::*;
        // Pool 240,40 (500 of stock losses would be 500; a 500 gov-bond loss counts 240,40).
        let a = assess(
            &[
                ev(2025, TaxRegime::GovernmentBond, Other, dec!(-500)),
                ev(2026, TaxRegime::GovernmentBond, Other, dec!(1000)),
            ],
            2026,
        );
        assert_eq!(a.pools[0].amount, dec!(240.40));
        // 1000 × 48,08% − 240,40 = 240,40 of base → 500 of gain left at 12,5% = 62,5.
        assert_eq!(a.other_taxable, dec!(500));
        assert_eq!(a.total_tax, dec!(62.50));
        // Same-year losses go to crypto (33%) before stocks (26%).
        let b = assess(
            &[
                ev(2026, TaxRegime::Standard, Other, dec!(100)),
                ev(2026, TaxRegime::Crypto, Other, dec!(100)),
                ev(2026, TaxRegime::Standard, Other, dec!(-100)),
            ],
            2026,
        );
        let crypto = b.regimes.iter().find(|r| r.regime == TaxRegime::Crypto).unwrap();
        assert_eq!(crypto.tax, Decimal::ZERO);
        assert_eq!(b.total_tax, dec!(26));
    }

    #[test]
    fn regime_parse_falls_back_to_standard() {
        assert_eq!(TaxRegime::parse("crypto"), TaxRegime::Crypto);
        assert_eq!(TaxRegime::parse("government_bond"), TaxRegime::GovernmentBond);
        assert_eq!(TaxRegime::parse("whatever"), TaxRegime::Standard);
    }
}
