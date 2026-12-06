/**
 * Prepayment estimate for the loan detail (5.3), computed client-side with the same French amortisation the server
 * uses for the schedule: the API has no prepayment/simulation endpoint for loans.
 */

/** Suggested prepayment shown in the callout, capped at the residual debt. */
export const SUGGESTED_PREPAYMENT = 2000;

/** Months still needed to repay `residual` with a fixed instalment (French amortisation). */
export function monthsToRepay(residual: number, instalment: number, tanPct: number): number {
  if (residual <= 0 || instalment <= 0) return 0;
  const r = tanPct / 100 / 12;
  if (r === 0) return residual / instalment;
  const k = 1 - (r * residual) / instalment;
  // The instalment does not even cover the interest: never repaid.
  if (k <= 0) return Number.POSITIVE_INFINITY;
  return -Math.log(k) / Math.log(1 + r);
}

/** Effect of prepaying `amount` today, keeping the same instalment: interest saved and months gained. */
export function prepaymentEffect(
  residual: number,
  instalment: number,
  tanPct: number,
  amount: number,
): { savedInterest: number; monthsEarlier: number } {
  const after = Math.max(0, residual - amount);
  const before = monthsToRepay(residual, instalment, tanPct);
  const later = monthsToRepay(after, instalment, tanPct);
  if (!Number.isFinite(before) || !Number.isFinite(later)) return { savedInterest: 0, monthsEarlier: 0 };
  const interestBefore = before * instalment - residual;
  const interestAfter = later * instalment - after;
  return { savedInterest: Math.max(0, Math.round(interestBefore - interestAfter)), monthsEarlier: Math.floor(before - later) };
}
