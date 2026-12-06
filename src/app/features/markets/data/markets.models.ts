import type { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** 2.5 Mercati / 2.6 Mercato <asset> — mock market data (values from the mockups). */

/** Period of the "I tuoi asset" select. */
export type AssetPeriod = 'oggi' | 'settimana' | 'mese' | 'anno';
/** Range of the price chart on the detail screen. */
export type PriceRange = '1g' | '1s' | '1m' | '3m' | '1a' | '5a';

export interface MarketPosition {
  quantity: number;
  /** Average buy price in euro. */
  avgPrice: number;
}

export type AlertKind = 'below' | 'above' | 'weight';

export interface PriceAlert {
  id: string;
  kind: AlertKind;
  /** Price in euro (below/above) or portfolio weight in % (weight). */
  threshold: number;
  note: string;
  enabled: boolean;
}

export interface MarketAsset {
  /** Route param, lower case (`btc`). */
  symbol: string;
  name: string;
  ticker: string;
  kind: 'etf' | 'crypto' | 'index';
  icon: string;
  shape: ShapeName;
  price: number;
  /** Decimals used for the list price ("10.850 €", "138,0 €", "84,82 €"). */
  listDecimals: number;
  /** % change per period / range. */
  change: Record<AssetPeriod | '3m' | '5a', number>;
  /** Today's change in euro, when it is not simply derived from the % (mockup 2.6). */
  dayDelta?: number;
  position?: MarketPosition;
  alerts: PriceAlert[];
  /** Hand-made 1M series (BTC, from the mockup chart). */
  monthSeries?: number[];
}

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

/** "Effetto sul tuo portafoglio" per period (euro + %). */
export const PORTFOLIO_EFFECT: Record<AssetPeriod, { amount: number; pct: number }> = {
  oggi: { amount: 28.4, pct: 0.23 },
  settimana: { amount: 96.15, pct: 0.78 },
  mese: { amount: 312.0, pct: 2.56 },
  anno: { amount: 1280.0, pct: 11.4 },
};

export const PRICE_RANGE_OPTIONS: { value: PriceRange; label: string }[] = [
  { value: '1g', label: '1G' },
  { value: '1s', label: '1S' },
  { value: '1m', label: '1M' },
  { value: '3m', label: '3M' },
  { value: '1a', label: '1A' },
  { value: '5a', label: '5A' },
];

const below = (id: string, threshold: number, enabled = true): PriceAlert => ({
  id,
  kind: 'below',
  threshold,
  note: 'Occasione di acquisto',
  enabled,
});
const above = (id: string, threshold: number, enabled = true): PriceAlert => ({
  id,
  kind: 'above',
  threshold,
  note: 'Valuta presa di profitto',
  enabled,
});

export const MARKET_ASSETS: MarketAsset[] = [
  {
    symbol: 'vwce',
    name: 'FTSE All-World',
    ticker: 'VWCE · ETF',
    kind: 'etf',
    icon: 'public',
    shape: 'cookie',
    price: 84.82,
    listDecimals: 2,
    change: { oggi: 0.58, settimana: 1.4, mese: 2.9, '3m': 5.2, anno: 14.1, '5a': 58.3 },
    position: { quantity: 30, avgPrice: 76.2 },
    alerts: [below('vwce-1', 78)],
  },
  {
    symbol: 'ispy',
    name: 'Cybersecurity',
    ticker: 'ISPY · ETF',
    kind: 'etf',
    icon: 'security',
    shape: 'square',
    price: 6.84,
    listDecimals: 2,
    change: { oggi: 1.12, settimana: 2.6, mese: 4.1, '3m': 7.9, anno: 18.6, '5a': 64.0 },
    position: { quantity: 40, avgPrice: 6.1 },
    alerts: [above('ispy-1', 7.5, false)],
  },
  {
    symbol: 'grid',
    name: 'Smart Grid',
    ticker: 'GRID · ETF',
    kind: 'etf',
    icon: 'bolt',
    shape: 'circle',
    price: 36.93,
    listDecimals: 2,
    change: { oggi: 0.21, settimana: -0.6, mese: 1.8, '3m': 3.4, anno: 9.7, '5a': 41.2 },
    position: { quantity: 8, avgPrice: 33.5 },
    alerts: [],
  },
  {
    symbol: 'smh',
    name: 'Semiconduttori',
    ticker: 'SMH · ETF',
    kind: 'etf',
    icon: 'memory',
    shape: 'gem',
    price: 48.1,
    listDecimals: 2,
    change: { oggi: -0.87, settimana: -2.3, mese: 3.6, '3m': 9.8, anno: 27.4, '5a': 182.5 },
    position: { quantity: 5, avgPrice: 41.2 },
    alerts: [below('smh-1', 44), above('smh-2', 55, false)],
  },
  {
    symbol: 'ufo',
    name: 'Space Economy',
    ticker: 'UFO · ETF',
    kind: 'etf',
    icon: 'rocket_launch',
    shape: 'leaf',
    price: 27.45,
    listDecimals: 2,
    change: { oggi: 2.3, settimana: 3.1, mese: -1.4, '3m': 4.6, anno: 12.2, '5a': 23.9 },
    position: { quantity: 6, avgPrice: 24.9 },
    alerts: [],
  },
  {
    symbol: 'btc',
    name: 'Bitcoin',
    ticker: 'BTC',
    kind: 'crypto',
    icon: 'currency_bitcoin',
    shape: 'flower',
    price: 10850,
    listDecimals: 0,
    change: { oggi: -1.24, settimana: -3.8, mese: 19.4, '3m': 8.7, anno: 42.6, '5a': 214.0 },
    dayDelta: -137.2,
    position: { quantity: 0.0495, avgPrice: 9120 },
    alerts: [
      below('btc-1', 9500),
      above('btc-2', 13000),
      { id: 'btc-3', kind: 'weight', threshold: 5, note: 'Rischio concentrazione crypto', enabled: false },
    ],
    // Read off the mockup chart (2.6, range 1M).
    monthSeries: [9087, 9519, 9303, 10151, 10584, 10268, 11116, 11648, 11216, 10900, 11016, 10850],
  },
  {
    symbol: 'eth',
    name: 'Ethereum',
    ticker: 'ETH',
    kind: 'crypto',
    icon: 'diamond',
    shape: 'pill',
    price: 3567,
    listDecimals: 0,
    change: { oggi: -0.45, settimana: -2.1, mese: 11.8, '3m': 4.3, anno: 31.5, '5a': 148.0 },
    position: { quantity: 0.042, avgPrice: 2980 },
    alerts: [below('eth-1', 3000)],
  },
  {
    symbol: 'sol',
    name: 'Solana',
    ticker: 'SOL',
    kind: 'crypto',
    icon: 'sunny',
    shape: 'clover',
    price: 138,
    listDecimals: 1,
    change: { oggi: 3.1, settimana: 6.4, mese: 15.2, '3m': -6.8, anno: 54.1, '5a': 320.0 },
    position: { quantity: 0.35, avgPrice: 121 },
    alerts: [],
  },
  {
    symbol: 'link',
    name: 'Chainlink',
    ticker: 'LINK',
    kind: 'crypto',
    icon: 'link',
    shape: 'cookie',
    price: 13.36,
    listDecimals: 2,
    change: { oggi: 0.9, settimana: -1.7, mese: 6.3, '3m': -12.4, anno: -8.9, '5a': 35.0 },
    position: { quantity: 3.2, avgPrice: 15.4 },
    alerts: [above('link-1', 16)],
  },
];

/** Market index tiles at the top of 2.5 (no position). */
export interface MarketIndex {
  label: string;
  /** Detail route param. */
  symbol: string;
  change: number;
  spark: number[];
}

export const MARKET_INDICES: MarketIndex[] = [
  { label: 'FTSE All-World', symbol: 'vwce', change: 0.42, spark: [7, 14, 10, 17, 20, 21] },
  { label: 'S&P 500', symbol: 'spx', change: 0.61, spark: [10, 9, 12, 14, 15, 19] },
  { label: 'Bitcoin', symbol: 'btc', change: -1.24, spark: [20, 21, 16, 14, 12, 9] },
];

/** Instruments reachable from the index tiles but not held. */
const EXTRA_ASSETS: MarketAsset[] = [
  {
    symbol: 'spx',
    name: 'S&P 500',
    ticker: 'SPX',
    kind: 'index',
    icon: 'show_chart',
    shape: 'circle',
    price: 5742.3,
    listDecimals: 2,
    change: { oggi: 0.61, settimana: 1.2, mese: 2.4, '3m': 4.9, anno: 17.8, '5a': 79.6 },
    alerts: [],
  },
];

export function findAsset(symbol: string | undefined): MarketAsset | undefined {
  const s = (symbol ?? '').toLowerCase();
  return [...MARKET_ASSETS, ...EXTRA_ASSETS].find((a) => a.symbol === s);
}

const RANGE_POINTS: Record<PriceRange, number> = { '1g': 24, '1s': 28, '1m': 12, '3m': 13, '1a': 12, '5a': 20 };
const RANGE_CHANGE_KEY: Record<PriceRange, keyof MarketAsset['change']> = {
  '1g': 'oggi',
  '1s': 'settimana',
  '1m': 'mese',
  '3m': '3m',
  '1a': 'anno',
  '5a': '5a',
};

/** Small deterministic PRNG so every range always draws the same line. */
function rng(seed: string): () => number {
  let h = 1779033703;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Price series for a range: a noisy walk that ends on the current price. */
export function priceSeries(asset: MarketAsset, range: PriceRange): number[] {
  if (range === '1m' && asset.monthSeries) return asset.monthSeries;
  const n = RANGE_POINTS[range];
  const end = asset.price;
  const start = end / (1 + asset.change[RANGE_CHANGE_KEY[range]] / 100);
  const vol = asset.kind === 'crypto' ? 0.09 : 0.035;
  const swing = Math.abs(end - start) * 0.6 + end * vol * (range === '1g' ? 0.25 : range === '1s' ? 0.5 : 1);
  const rand = rng(`${asset.symbol}-${range}`);
  let drift = 0;
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    drift = drift * 0.55 + (rand() - 0.5);
    const noise = i === 0 || i === n - 1 ? 0 : drift * swing * Math.sin(Math.PI * t);
    return Math.round((start + (end - start) * t + noise) * 100) / 100;
  });
}
