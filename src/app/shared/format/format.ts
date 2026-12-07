/**
 * Italian number formatting used across Money You (pure functions; the only Angular piece is the
 * "Nascondi importi" signal in `privacy.ts`).
 *
 * One style everywhere (never write `` `${x} €` `` by hand, always go through these functions or the pipes):
 * - euro symbol **before** the number, with a no-break space: `€ 12.480`, `€ 12.480,35`
 * - thousands separator `.`, decimal comma `,`, grouping always on (`€ 1.000`, not `€ 1000`)
 * - signs: `+` and the real minus sign U+2212 `−` (never a hyphen), before the symbol: `+€ 312`, `−€ 1.508`
 * - decimals: 0 in summaries and totals, 2 for prices, quotes and single movements (`formatPrice`)
 * - compact (`€ 12,5k`, `€ 1,2M`) only where space demands it: chart axes, waterfall labels, chips
 * - percentages with 1 decimal (`37,1%`), percentage points with ` pt` (`−2,4 pt`)
 * - every euro amount honours "Nascondi importi" (`€ ••••`), unless `reveal: true` (input values)
 *
 * @example
 * formatEuro(12480)                       // "€ 12.480"
 * formatEuro(12480.35, { decimals: 2 })   // "€ 12.480,35"
 * formatEuro(312, { signed: true })       // "+€ 312"
 * formatEuro(-1508)                       // "−€ 1.508"
 * formatEuro(12480, { compact: true })    // "€ 12,5k"
 * formatEuro(180, { per: 'mese' })        // "€ 180/mese"
 * formatPrice(73.28, 'quota')             // "€ 73,28/quota"
 * formatInputAmount(2500.5)               // "2.500,50" (never masked, for text fields)
 * formatNumber(12480, { compact: true })  // "12,5k"
 * formatPercent(37.1)                     // "37,1%"
 * formatPercent(2.9, { signed: true })    // "+2,9%"
 * formatPoints(-2.4)                      // "−2,4 pt"
 */
import { MASK, amountsHidden } from './privacy';

/** Unicode minus sign (U+2212). */
export const MINUS = '−';
/** Non-breaking space used between symbol and number so amounts never wrap. */
export const NBSP = ' ';

export interface NumberFormatOptions {
  /** Fixed number of decimals. `'auto'` = 0 for integers, 2 otherwise. Default 0. */
  decimals?: number | 'auto';
  /** Prefix positive values with `+` (zero stays unsigned). Default false. */
  signed?: boolean;
  /** Compact thousands/millions: `12,5k`, `1,2M` (1 decimal unless `decimals` is set). Default false. */
  compact?: boolean;
}

export interface EuroFormatOptions extends NumberFormatOptions {
  /** `'prefix'` (`€ 12.480`, default, the app style) or `'none'` (`12.480`, e.g. next to a `€` already on screen). */
  symbol?: 'prefix' | 'none';
  /** Unit after the amount, without the slash: `'mese'` → `€ 180/mese`, `'quota'` → `€ 73,28/quota`. */
  per?: string;
  /** Ignore "Nascondi importi" (values typed in or shown inside an input field). Default false. */
  reveal?: boolean;
}

export interface PercentFormatOptions extends Omit<NumberFormatOptions, 'compact'> {
  /** `value` is a fraction (0.371 → 37,1%) instead of percentage points (37.1 → 37,1%). Default false. */
  fraction?: boolean;
}

function resolveDecimals(value: number, decimals: number | 'auto' | undefined): number {
  if (decimals === 'auto') return Number.isInteger(value) ? 0 : 2;
  return decimals ?? 0;
}

/** Sign prefix for a value: `−` for negatives, `+` for positives when `signed`, else empty. */
export function signOf(value: number, signed = false): string {
  if (value < 0) return MINUS;
  if (signed && value > 0) return '+';
  return '';
}

/** Absolute value formatted with Italian separators: `formatAbs(12480.5, 2)` → `"12.480,50"`. */
export function formatAbs(value: number, decimals = 0): string {
  // Manual grouping: the it-IT Intl locale skips the separator for 4-digit numbers
  // ("1000"), while the mockups always group ("€ 1.000").
  const [int, frac] = Math.abs(value).toFixed(decimals).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return frac ? `${grouped},${frac}` : grouped;
}

/** Absolute value in compact form: `12480` → `"12,5k"`, `1_250_000` → `"1,3M"`, `950` → `"950"`. */
function compactAbs(value: number, decimals: number | 'auto' | undefined): string {
  const abs = Math.abs(value);
  const d = (v: number) => (decimals === undefined ? 1 : resolveDecimals(v, decimals));
  if (abs >= 1_000_000) return formatAbs(abs / 1_000_000, d(abs / 1_000_000)).replace(/,0+$/, '') + 'M';
  if (abs >= 1_000) return formatAbs(abs / 1_000, d(abs / 1_000)).replace(/,0+$/, '') + 'k';
  return formatAbs(abs, resolveDecimals(abs, decimals));
}

/** True when `value` rounds to zero at `decimals`, so it gets no sign. */
function roundsToZero(value: number, decimals: number): boolean {
  return Number(Math.abs(value).toFixed(decimals)) === 0;
}

/** Plain number: `formatNumber(-1234.5, { decimals: 1 })` → `"−1.234,5"`; `{ compact: true }` → `"−1,2k"`. */
export function formatNumber(value: number, opts: NumberFormatOptions = {}): string {
  const d = resolveDecimals(value, opts.decimals);
  const body = opts.compact ? compactAbs(value, opts.decimals) : formatAbs(value, d);
  const isZero = opts.compact ? value === 0 : roundsToZero(value, d);
  return (isZero ? '' : signOf(value, opts.signed)) + body;
}

/** Euro amount, see the file header for examples. Masked (`€ ••••`) while amounts are hidden. */
export function formatEuro(value: number, opts: EuroFormatOptions = {}): string {
  const per = opts.per ? `/${opts.per}` : '';
  const symbol = (opts.symbol ?? 'prefix') === 'prefix' ? `€${NBSP}` : '';
  if (!opts.reveal && amountsHidden()) return `${symbol}${MASK}${per}`;
  const d = resolveDecimals(value, opts.decimals);
  const body = opts.compact ? compactAbs(value, opts.decimals) : formatAbs(value, d);
  const isZero = opts.compact ? value === 0 : roundsToZero(value, d);
  const sign = isZero ? '' : signOf(value, opts.signed);
  return `${sign}${symbol}${body}${per}`;
}

/**
 * Price or quote per unit: 2 decimals, 0 from € 10.000 up (`€ 73,28`, `€ 88.000`), optionally per unit.
 * `formatPrice(9120.5, 'BTC')` → `"€ 9.120,50/BTC"`.
 * Not masked by default: a unit price says nothing about how much someone owns (pass `reveal: false` to mask it).
 */
export function formatPrice(value: number, per?: string, opts: Omit<EuroFormatOptions, 'decimals' | 'per'> = {}): string {
  return formatEuro(value, { reveal: true, ...opts, decimals: Math.abs(value) >= 10_000 ? 0 : 2, per });
}

/** Value for an amount input field: no symbol, `'auto'` decimals, never masked. `2500.5` → `"2.500,50"`. */
export function formatInputAmount(value: number): string {
  return formatEuro(value, { symbol: 'none', decimals: 'auto', reveal: true });
}

/** Percentage. Default 1 decimal: `formatPercent(37.1)` → `"37,1%"`. */
export function formatPercent(value: number, opts: PercentFormatOptions = {}): string {
  const v = opts.fraction ? value * 100 : value;
  return formatNumber(v, { decimals: opts.decimals ?? 1, signed: opts.signed }) + '%';
}

/** Percentage points delta, signed by default: `formatPoints(-2.4)` → `"−2,4 pt"`. */
export function formatPoints(value: number, opts: NumberFormatOptions = {}): string {
  return formatNumber(value, { decimals: opts.decimals ?? 1, signed: opts.signed ?? true }) + `${NBSP}pt`;
}

/** Parts of an amount for the "big number + small decimals" display (`mu-amount`). */
export interface AmountParts {
  /** Sign and symbol before the number, e.g. `"−€ "` or `"+"`; empty when none. */
  prefix: string;
  /** Integer part with grouping, e.g. `"12.480"` (or `"••••"` while amounts are hidden). */
  integer: string;
  /** Decimal part including the comma, e.g. `",35"`; empty when `decimals` is 0 or amounts are hidden. */
  fraction: string;
}

/** Split an amount into display parts: `splitAmount(12480.35)` → `{ prefix: "€ ", integer: "12.480", fraction: ",35" }`. */
export function splitAmount(
  value: number,
  opts: { decimals?: number; signed?: boolean; symbol?: 'prefix' | 'none'; reveal?: boolean } = {},
): AmountParts {
  const symbol = (opts.symbol ?? 'prefix') === 'prefix' ? `€${NBSP}` : '';
  if (!opts.reveal && amountsHidden()) return { prefix: symbol, integer: MASK, fraction: '' };
  const d = opts.decimals ?? 2;
  const full = formatAbs(value, d);
  const comma = full.indexOf(',');
  const integer = comma === -1 ? full : full.slice(0, comma);
  const fraction = comma === -1 ? '' : full.slice(comma);
  const sign = roundsToZero(value, d) ? '' : signOf(value, opts.signed);
  return { prefix: sign + symbol, integer, fraction };
}
