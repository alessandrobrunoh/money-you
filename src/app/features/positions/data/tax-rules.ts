/**
 * Italian tax rules for the 3.6 preview, mirroring `backend/crates/api/src/domain/tax.rs` (2026 rules). The API
 * has no per-operation estimate endpoint (`GET /accounts/{a}/taxes` only assesses a whole year), so the preview
 * computes the same formulas here: when a rate changes there, change it here too.
 */

export type TaxRegime = 'standard' | 'government_bond' | 'crypto';

/** Imposta di bollo on securities, and IC-CRIPTO on crypto: 0.20% a year (`STAMP_DUTY_PCT`, `CRYPTO_STAMP_DUTY_PCT`). */
export const STAMP_DUTY_PCT = 0.2;
/** Government bond gains enter the taxable base at 48.08% (`GOVERNMENT_BOND_TAXABLE_SHARE`). */
const GOVERNMENT_BOND_TAXABLE_SHARE = 0.4808;
const STANDARD_RATE_PCT = 26;
const GOVERNMENT_BOND_RATE_PCT = 12.5;
const CRYPTO_RATE_PCT_FROM_2026 = 33;
const CRYPTO_RATE_PCT_UNTIL_2025 = 26;
const CRYPTO_33_FROM_YEAR = 2026;
/** Losses offset *redditi diversi* of the following years, up to this many (`LOSS_CARRY_FORWARD_YEARS`). */
export const LOSS_CARRY_FORWARD_YEARS = 4;

/** `TaxRegime::parse`: unknown values fall back to the standard regime. */
export function taxRegime(value: string | null | undefined): TaxRegime {
  return value === 'government_bond' || value === 'crypto' ? value : 'standard';
}

/** `capital_gains_rate_pct`: the headline rate of a regime for gains realized in `year`. */
export function capitalGainsRatePct(regime: TaxRegime, year: number): number {
  if (regime === 'government_bond') return GOVERNMENT_BOND_RATE_PCT;
  if (regime === 'crypto') return year >= CRYPTO_33_FROM_YEAR ? CRYPTO_RATE_PCT_FROM_2026 : CRYPTO_RATE_PCT_UNTIL_2025;
  return STANDARD_RATE_PCT;
}

/**
 * Tax on the gain of one sell (`taxable_share` × `tax_on_gain`): government bonds are taxed at 26% on 48.08% of
 * the gain (= 12.5%). Losses owe nothing; offsets against other gains and losses are left to the year assessment.
 */
export function taxOnGain(gain: number, regime: TaxRegime, year: number): number {
  if (!(gain > 0)) return 0;
  const tax = regime === 'government_bond'
    ? gain * GOVERNMENT_BOND_TAXABLE_SHARE * STANDARD_RATE_PCT / 100
    : gain * capitalGainsRatePct(regime, year) / 100;
  return Math.round(tax * 100) / 100;
}

/** `Realized::gain` of a sell: `quantity × price − fees − quantity × average cost`. */
export function realizedGain(quantity: number, price: number, fees: number, avgPrice: number): number {
  return quantity * price - fees - quantity * avgPrice;
}

/** `stamp_duty_pro_rata`: `value × 0.20% × days held / days in the year`. */
export function stampDutyProRata(value: number, daysHeld: number, year: number): number {
  const days = daysInYear(year);
  if (!(daysHeld > 0) || !(value > 0)) return 0;
  return Math.round(value * (STAMP_DUTY_PCT / 100) * (Math.min(daysHeld, days) / days) * 100) / 100;
}

export function daysInYear(year: number): number {
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
}

/** Days from `from` to `to`, both `YYYY-MM-DD` and included. */
export function daysBetween(from: string, to: string): number {
  const utc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((utc(to) - utc(from)) / 86_400_000) + 1;
}
