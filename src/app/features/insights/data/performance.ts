import { HistoryPointDto } from '../../../core/data/portfolio.models';

/**
 * Performance figures derived from the value history (`/portfolio/history`): the API returns the series and the
 * simple period return, but no time-weighted return, volatility or drawdown, so they are computed here.
 *
 * Every step return removes the money paid in between two points:
 * `r = (V₁ − V₀ − (C₁ − C₀)) / V₀`, where `C` is `netContributions`.
 */

const DAY = 86_400_000;

function time(p: HistoryPointDto): number {
  return Date.parse(p.day);
}

/** Contribution-adjusted return between consecutive points (fractions, not percent). */
export function stepReturns(points: readonly HistoryPointDto[]): { day: string; r: number }[] {
  const out: { day: string; r: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.totalValue <= 0) continue;
    out.push({ day: b.day, r: (b.totalValue - a.totalValue - (b.netContributions - a.netContributions)) / a.totalValue });
  }
  return out;
}

/** Growth of 1 € with contributions removed, one value per point (starts at 1). */
export function twrIndex(points: readonly HistoryPointDto[]): { day: string; v: number }[] {
  if (!points.length) return [];
  const out = [{ day: points[0].day, v: 1 }];
  let v = 1;
  for (const s of stepReturns(points)) {
    v *= 1 + s.r;
    out.push({ day: s.day, v });
  }
  return out;
}

/** Time-weighted return over the series, percent. */
export function twrPct(points: readonly HistoryPointDto[]): number {
  const idx = twrIndex(points);
  return idx.length ? (idx[idx.length - 1].v - 1) * 100 : 0;
}

export function spanDays(points: readonly HistoryPointDto[]): number {
  return points.length < 2 ? 0 : (time(points[points.length - 1]) - time(points[0])) / DAY;
}

/** Annualized time-weighted return (CAGR of the index), percent. `null` for less than a month of data. */
export function annualizedPct(points: readonly HistoryPointDto[]): number | null {
  const days = spanDays(points);
  if (days < 28) return null;
  const growth = 1 + twrPct(points) / 100;
  return growth > 0 ? (growth ** (365 / days) - 1) * 100 : -100;
}

/** Annualized volatility of the step returns, percent. `null` with fewer than three returns. */
export function volatilityPct(points: readonly HistoryPointDto[]): number | null {
  const rs = stepReturns(points).map((s) => s.r);
  if (rs.length < 3) return null;
  const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
  const variance = rs.reduce((s, r) => s + (r - mean) ** 2, 0) / (rs.length - 1);
  const stepDays = spanDays(points) / rs.length;
  return Math.sqrt(variance) * Math.sqrt(365 / Math.max(1, stepDays)) * 100;
}

export interface Drawdown {
  /** Deepest fall from a previous high, percent (≤ 0). */
  pct: number;
  /** Day of the low. */
  day: string | null;
  /** Days from the low back to the previous high; `null` if not recovered yet. */
  recoveredInDays: number | null;
}

export function maxDrawdown(points: readonly HistoryPointDto[]): Drawdown {
  const idx = twrIndex(points);
  let peak = idx[0]?.v ?? 1;
  let worst: Drawdown = { pct: 0, day: null, recoveredInDays: null };
  let worstPeak = peak;
  for (const p of idx) {
    peak = Math.max(peak, p.v);
    const dd = (p.v / peak - 1) * 100;
    if (dd < worst.pct) {
      worst = { pct: dd, day: p.day, recoveredInDays: null };
      worstPeak = peak;
    }
  }
  if (worst.day) {
    const low = Date.parse(worst.day);
    const back = idx.find((p) => Date.parse(p.day) > low && p.v >= worstPeak);
    if (back) worst.recoveredInDays = Math.round((Date.parse(back.day) - low) / DAY);
  }
  return worst;
}

/**
 * Return of each calendar month, percent, keyed `YYYY-MM`: from the last point of the previous month to the last
 * point of the month. The first month of the series has no base and is left out.
 */
export function monthlyReturns(points: readonly HistoryPointDto[]): Map<string, number> {
  const lastOfMonth = new Map<string, HistoryPointDto>();
  for (const p of points) lastOfMonth.set(p.day.slice(0, 7), p);
  const ends = [...lastOfMonth.values()];
  const out = new Map<string, number>();
  for (const s of stepReturns(ends)) out.set(s.day.slice(0, 7), s.r * 100);
  return out;
}

/** Simple period figures as the server defines them (`gain = change − new contributions`, return on start). */
export function periodGain(points: readonly HistoryPointDto[]): { gain: number; pct: number; paidIn: number } {
  if (points.length < 2) return { gain: 0, pct: 0, paidIn: 0 };
  const a = points[0];
  const b = points[points.length - 1];
  const paidIn = b.netContributions - a.netContributions;
  const gain = b.totalValue - a.totalValue - paidIn;
  return { gain, pct: a.totalValue > 0 ? (gain / a.totalValue) * 100 : 0, paidIn };
}
