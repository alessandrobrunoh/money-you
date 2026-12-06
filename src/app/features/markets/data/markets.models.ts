import type { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** 2.5 Mercati / 2.6 Mercato <asset> — view models, options and API shapes (`routes/catalog`, `portfolio/alerts`). */

/** Period of the "I tuoi asset" select. */
export type AssetPeriod = 'oggi' | 'settimana' | 'mese' | 'anno';
/** Range of the price chart on the detail screen. */
export type PriceRange = '1g' | '1s' | '1m' | '3m' | '1a' | '5a';

export const ASSET_PERIOD_OPTIONS: { value: AssetPeriod; label: string }[] = [
  { value: 'oggi', label: 'Oggi' },
  { value: 'settimana', label: 'Settimana' },
  { value: 'mese', label: 'Mese' },
  { value: 'anno', label: 'Anno' },
];

/** Hero title suffix per period. */
export const ASSET_PERIOD_TITLE: Record<AssetPeriod, string> = {
  oggi: 'oggi',
  settimana: 'questa settimana',
  mese: 'questo mese',
  anno: "quest'anno",
};

export const PRICE_RANGE_OPTIONS: { value: PriceRange; label: string }[] = [
  { value: '1g', label: '1G' },
  { value: '1s', label: '1S' },
  { value: '1m', label: '1M' },
  { value: '3m', label: '3M' },
  { value: '1a', label: '1A' },
  { value: '5a', label: '5A' },
];

export type AlertKind = 'below' | 'above' | 'weight';

/** A price alert row on 2.6. */
export interface PriceAlert {
  id: string;
  kind: AlertKind;
  /** Price in euro (below/above) or portfolio weight in % (weight). */
  threshold: number;
  note: string;
  enabled: boolean;
}

/** Index tile at the top of 2.5. */
export interface MarketIndex {
  label: string;
  /** Detail route param (lower-case ticker). */
  symbol: string;
  change: number;
  spark: number[];
}

/**
 * Index tiles. The catalog has no market indices, so each tile shows an ETF/asset that tracks it (local fallback
 * until the API exposes indices).
 */
export const INDEX_PROXIES: { label: string; ticker: string }[] = [
  { label: 'FTSE All-World', ticker: 'VWCE' },
  { label: 'S&P 500', ticker: 'SXR8' },
  { label: 'Bitcoin', ticker: 'BTC' },
];

// ---------- API shapes ----------

export interface QuoteDto {
  price: number;
  changePctDay: number;
  asOf: string;
}

/** `GET /instruments`, `GET /instruments/{id}`. */
export interface InstrumentDto {
  id: string;
  name: string;
  isin: string | null;
  ticker: string;
  kind: 'etf' | 'etc' | 'stock' | 'crypto' | 'bond' | 'fund' | 'cash';
  currency: string;
  quote: QuoteDto | null;
}

/** `GET /instruments/{id}/prices?from=&to=`: daily closes. */
export interface PriceSeriesDto {
  instrumentId: string;
  from: string;
  to: string;
  bars: { day: string; close: number }[];
}

/** `GET /accounts/{a}/alerts`. */
export interface AlertDto {
  id: string;
  instrumentId: string;
  ticker: string | null;
  kind: AlertKind;
  threshold: number;
  active: boolean;
  current: number | null;
  triggered: boolean;
}

// ---------- helpers ----------

const SHAPES: ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf', 'flower', 'pill', 'clover'];

export function assetShape(i: number): ShapeName {
  return SHAPES[i % SHAPES.length];
}

const KIND_ICON: Record<string, string> = {
  etf: 'show_chart',
  etc: 'diamond',
  stock: 'candlestick_chart',
  bond: 'receipt_long',
  fund: 'pie_chart',
  crypto: 'token',
  cash: 'payments',
};

export function instrumentIcon(kind: string, ticker: string): string {
  if (ticker === 'BTC') return 'currency_bitcoin';
  return KIND_ICON[kind] ?? 'show_chart';
}

/** Supporting line in lists: "VWCE · ETF", "BTC". */
export function tickerLabel(ticker: string, kind: string): string {
  return kind === 'etf' || kind === 'etc' ? `${ticker} · ${kind.toUpperCase()}` : ticker;
}

/** `YYYY-MM-DD` of `days` days ago. */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Days covered by each period / range. */
export const PERIOD_DAYS: Record<AssetPeriod, number> = { oggi: 1, settimana: 7, mese: 30, anno: 365 };
export const RANGE_DAYS: Record<PriceRange, number> = { '1g': 1, '1s': 7, '1m': 30, '3m': 91, '1a': 365, '5a': 1826 };

/** Close on the last bar at or before `day` (or the first bar when the series starts later). */
export function closeAt(bars: readonly { day: string; close: number }[], day: string): number | null {
  if (!bars.length) return null;
  let found = bars[0].close;
  for (const b of bars) {
    if (b.day > day) break;
    found = b.close;
  }
  return found;
}

export function alertNote(kind: AlertKind): string {
  switch (kind) {
    case 'below':
      return 'Occasione di acquisto';
    case 'above':
      return 'Valuta presa di profitto';
    default:
      return 'Rischio concentrazione';
  }
}
