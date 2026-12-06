/**
 * Italian number formatting used across Money You (pure functions, no Angular).
 *
 * Conventions from the mockups:
 * - thousands separator `.`, decimal separator `,` – grouping always on (`€ 1.000`, not `€ 1000`)
 * - euro symbol before the number with a space: `€ 12.480`
 * - signs: `+` and the real minus sign U+2212 `−` (never a hyphen): `+€ 312`, `−€ 1.508`, `−2,4 pt`
 *
 * @example
 * formatEuro(12480)                       // "€ 12.480"
 * formatEuro(12480.35, { decimals: 2 })   // "€ 12.480,35"
 * formatEuro(312, { signed: true })       // "+€ 312"
 * formatEuro(-1508)                       // "−€ 1.508"
 * formatEuro(10850, { decimals: 2, symbol: 'suffix' }) // "10.850,00 €"
 * formatEuro(12480, { compact: true })    // "€ 12,5k"
 * formatPercent(37.1)                     // "37,1%"
 * formatPercent(2.9, { signed: true })    // "+2,9%"
 * formatPoints(-2.4)                      // "−2,4 pt"
 */

/** Unicode minus sign (U+2212). */
export const MINUS = '−';
/** Non-breaking space used between symbol and number so amounts never wrap. */
export const NBSP = ' ';

export interface NumberFormatOptions {
  /** Fixed number of decimals. `'auto'` = 0 for integers, 2 otherwise. Default 0. */
  decimals?: number | 'auto';
  /** Prefix positive values with `+` (zero stays unsigned). Default false. */
  signed?: boolean;
}

export interface EuroFormatOptions extends NumberFormatOptions {
  /** Where the € goes: `'prefix'` (`€ 12.480`, default), `'suffix'` (`12.480 €`) or `'none'`. */
  symbol?: 'prefix' | 'suffix' | 'none';
  /** Compact thousands/millions: `€ 12,5k`, `€ 1,2M`. Default false. */
  compact?: boolean;
}

export interface PercentFormatOptions extends NumberFormatOptions {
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

/** Plain number: `formatNumber(-1234.5, { decimals: 1 })` → `"−1.234,5"`. */
export function formatNumber(value: number, opts: NumberFormatOptions = {}): string {
  const d = resolveDecimals(value, opts.decimals);
  const isZero = Number(Math.abs(value).toFixed(d)) === 0;
  return (isZero ? '' : signOf(value, opts.signed)) + formatAbs(value, d);
}

function compactParts(value: number, decimals: number | 'auto' | undefined): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return formatAbs(abs / 1_000_000, decimals === undefined ? 1 : resolveDecimals(abs, decimals)).replace(/,0$/, '') + 'M';
  if (abs >= 1_000) return formatAbs(abs / 1_000, decimals === undefined ? 1 : resolveDecimals(abs, decimals)).replace(/,0$/, '') + 'k';
  return formatAbs(abs, resolveDecimals(abs, decimals));
}

/** Euro amount, see file header for examples. */
export function formatEuro(value: number, opts: EuroFormatOptions = {}): string {
  const d = resolveDecimals(value, opts.decimals);
  const body = opts.compact ? compactParts(value, opts.decimals) : formatAbs(value, d);
  const isZero = !opts.compact && Number(Math.abs(value).toFixed(d)) === 0;
  const sign = isZero ? '' : signOf(value, opts.signed);
  switch (opts.symbol ?? 'prefix') {
    case 'suffix':
      return `${sign}${body}${NBSP}€`;
    case 'none':
      return `${sign}${body}`;
    default:
      return `${sign}€${NBSP}${body}`;
  }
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
  /** Integer part with grouping, e.g. `"12.480"`. */
  integer: string;
  /** Decimal part including the comma, e.g. `",35"`; empty when `decimals` is 0. */
  fraction: string;
  /** Symbol after the number, e.g. `" €"` for suffix style; empty otherwise. */
  suffix: string;
}

/** Split an amount into display parts: `splitAmount(12480.35)` → `{ prefix: "€ ", integer: "12.480", fraction: ",35", suffix: "" }`. */
export function splitAmount(
  value: number,
  opts: { decimals?: number; signed?: boolean; symbol?: 'prefix' | 'suffix' | 'none' } = {},
): AmountParts {
  const d = opts.decimals ?? 2;
  const full = formatAbs(value, d);
  const comma = full.indexOf(',');
  const integer = comma === -1 ? full : full.slice(0, comma);
  const fraction = comma === -1 ? '' : full.slice(comma);
  const isZero = Number(Math.abs(value).toFixed(d)) === 0;
  const sign = isZero ? '' : signOf(value, opts.signed);
  const symbol = opts.symbol ?? 'prefix';
  return {
    prefix: sign + (symbol === 'prefix' ? `€${NBSP}` : ''),
    integer,
    fraction,
    suffix: symbol === 'suffix' ? `${NBSP}€` : '',
  };
}
