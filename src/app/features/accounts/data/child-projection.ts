/**
 * Projection and risk glide path of a child account (8.6), computed from the API's balance, policy and goal.
 * The backend has no endpoint for either, so the rules live here.
 */

/** Return assumed when the account has no goal with its own expected return (growth policy, as goals use). */
export const DEFAULT_RETURN_PCT = 5;
/** Equity share the automatic glide path reaches at the transfer age. */
export const GLIDE_END_EQUITY_PCT = 30;

/** Value after `months` with `monthly` contributions at `annualPct`, compounded monthly. */
export function futureValue(balance: number, monthly: number, annualPct: number, months: number): number {
  const r = Math.pow(1 + annualPct / 100, 1 / 12) - 1;
  if (r === 0) return balance + monthly * months;
  const growth = Math.pow(1 + r, months);
  return balance * growth + (monthly * (growth - 1)) / r;
}

/** Whole months from `from` to `to` (0 when `to` is in the past). */
export function monthsBetween(from: Date, to: Date): number {
  return Math.max(0, (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()));
}

export interface ChildProjection {
  /** Projected value with the monthly contribution ("Stima con PAC"), `points` values from today. */
  base: number[];
  /** Straight path from today's balance to the target ("Obiettivo"). */
  target: number[];
  labels: string[];
  final: number;
}

export function projectChild(
  balance: number,
  monthly: number,
  annualPct: number,
  goal: number,
  start: Date,
  end: Date,
  points = 12,
): ChildProjection {
  const months = monthsBetween(start, end);
  const base: number[] = [];
  const target: number[] = [];
  for (let i = 0; i < points; i++) {
    const t = points > 1 ? i / (points - 1) : 1;
    base.push(Math.round(futureValue(balance, monthly, annualPct, months * t)));
    target.push(Math.round(balance + (goal - balance) * t));
  }
  const mid = new Date(start.getFullYear(), start.getMonth() + Math.round(months / 2), 1);
  return {
    base,
    target,
    labels: ['oggi', String(mid.getFullYear()), String(end.getFullYear())],
    final: base[base.length - 1] ?? balance,
  };
}

/** Equity share per remaining year (first = today), sliding linearly to {@link GLIDE_END_EQUITY_PCT}. */
export function glidePath(currentEquityPct: number, years: number): number[] {
  const n = Math.max(1, years);
  const start = Math.round(currentEquityPct);
  const end = Math.min(start, GLIDE_END_EQUITY_PCT);
  return Array.from({ length: n }, (_, i) => Math.round(n > 1 ? start + ((end - start) * i) / (n - 1) : start));
}
