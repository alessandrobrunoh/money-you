/** Positions held on the connected platforms (3.3 list, 3.4 detail). Values copied from the mockups. */

export type ChartRange = '3m' | '1a' | 'tutto';

export interface RangeSeries {
  /** Market value over time. */
  valore: number[];
  /** Cumulative money paid in. */
  versato: number[];
}

export type PositionEventKind = 'buy' | 'sell' | 'update' | 'move' | 'interest' | 'deposit' | 'withdraw';

export interface PositionEvent {
  kind: PositionEventKind;
  title: string;
  detail: string;
  /** `null` = no money involved (shown as "—"). */
  amount: number | null;
}

export interface PositionMetric {
  label: string;
  value: string;
}

export interface Position {
  id: string;
  platformId: string;
  name: string;
  /** Glyph in the 40px circle of the 3.3 row (₿, Ξ, S, …). */
  glyph: string;
  /** Catalogue instrument (3.5/3.6) used by "Nuovo acquisto". */
  instrumentId?: string;
  /** 3.3 row supporting text. */
  supporting: string;
  /** 3.4 hero first line. */
  heroLine: string;
  value: number;
  invested: number;
  /** Cash account: no "Versato" series, no gain chip. */
  cash?: boolean;
  metrics: [PositionMetric, PositionMetric];
  /** Target share of the whole portfolio, in percent. */
  targetPct: number;
  history: Record<ChartRange, RangeSeries>;
  events: PositionEvent[];
}

/** Sum of all platforms in 3.3 ("€ 12.522,70"). */
export const PORTFOLIO_TOTAL = 12522.7;

/** Platform totals as shown in the 3.3 group headers. */
export const PLATFORM_TOTALS: Record<string, number> = {
  kraken: 786.4,
  'trade-republic': 7116.2,
  revolut: 4620.1,
};

/* ───────── deterministic mock series ───────── */

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Trend from `from` to `to` with a gentle, repeatable wobble (`wobble` = absolute amplitude). */
function wave(from: number, to: number, n: number, wobble: number, seed: number): number[] {
  return Array.from({ length: n }, (_, i) => {
    if (i === 0) return from;
    if (i === n - 1) return to;
    const t = i / (n - 1);
    const noise = Math.sin(i * 1.7 + seed) * wobble + Math.sin(i * 0.6 + seed * 2) * wobble * 0.6;
    return round2(from + (to - from) * t + noise);
  });
}

/** Step-like cumulative contributions from `from` to `to`. */
function steps(from: number, to: number, n: number, seed: number): number[] {
  const weights = Array.from({ length: n - 1 }, (_, i) => 0.6 + Math.abs(Math.sin(i * 2.3 + seed)));
  const sum = weights.reduce((a, b) => a + b, 0);
  let acc = from;
  return [from, ...weights.map((w, i) => (i === n - 2 ? to : round2((acc += ((to - from) * w) / sum))))];
}

interface SeriesSpec {
  /** Value at the start of each range. */
  start: Record<ChartRange, number>;
  /** Paid-in at the start of each range. */
  investedStart: Record<ChartRange, number>;
  /** Wobble as a share of the value. */
  vol: number;
  seed: number;
}

const POINTS: Record<ChartRange, number> = { '3m': 10, '1a': 12, tutto: 12 };

function buildHistory(value: number, invested: number, spec: SeriesSpec): Record<ChartRange, RangeSeries> {
  const ranges: ChartRange[] = ['3m', '1a', 'tutto'];
  return Object.fromEntries(
    ranges.map((r, k) => [
      r,
      {
        valore: wave(spec.start[r], value, POINTS[r], value * spec.vol, spec.seed + k),
        versato: steps(spec.investedStart[r], invested, POINTS[r], spec.seed + k),
      },
    ]),
  ) as Record<ChartRange, RangeSeries>;
}

/* ───────── positions ───────── */

export const POSITIONS: readonly Position[] = [
  {
    id: 'btc-kraken',
    platformId: 'kraken',
    name: 'Bitcoin',
    glyph: '₿',
    instrumentId: 'btc',
    supporting: '0,0495 BTC · Wallet Layer 1',
    heroLine: '0,0495 BTC · Wallet Layer 1 · Kraken',
    value: 537.08,
    invested: 451.44,
    metrics: [
      { label: 'Prezzo medio', value: '9.120 €/BTC' },
      { label: 'Prezzo attuale', value: '10.850 €/BTC' },
    ],
    targetPct: 2,
    history: {
      ...buildHistory(537.08, 451.44, {
        start: { '3m': 468.2, '1a': 380.5, tutto: 296.3 },
        investedStart: { '3m': 430.04, '1a': 389.6, tutto: 300.9 },
        vol: 0.03,
        seed: 1,
      }),
      // "Tutto" traced from the mockup chart.
      tutto: {
        valore: [296.3, 317.2, 347.3, 338.0, 398.2, 428.3, 419.0, 469.9, 502.4, 488.5, 520.9, 537.08],
        versato: [300.9, 310.2, 319.5, 324.1, 347.3, 361.2, 370.4, 393.6, 407.5, 426.0, 439.9, 451.44],
      },
    },
    events: [
      { kind: 'buy', title: 'Acquisto', detail: '3 dic · +0,001 BTC', amount: 10.85 },
      { kind: 'update', title: 'Valore aggiornato', detail: '1 nov · manuale', amount: 503.2 },
      { kind: 'buy', title: 'Acquisto', detail: '4 ott · +0,002 BTC', amount: 19.4 },
      { kind: 'move', title: 'Spostato', detail: '12 set · Spot → Wallet L1', amount: null },
    ],
  },
  {
    id: 'eth-kraken',
    platformId: 'kraken',
    name: 'Ethereum',
    glyph: 'Ξ',
    instrumentId: 'eth',
    supporting: '0,042 ETH · Spot',
    heroLine: '0,042 ETH · Spot · Kraken',
    value: 149.8,
    invested: 128.4,
    metrics: [
      { label: 'Prezzo medio', value: '3.057 €/ETH' },
      { label: 'Prezzo attuale', value: '3.567 €/ETH' },
    ],
    targetPct: 1.5,
    history: buildHistory(149.8, 128.4, {
      start: { '3m': 131.6, '1a': 104.2, tutto: 62.0 },
      investedStart: { '3m': 128.4, '1a': 97.2, tutto: 60.0 },
      vol: 0.05,
      seed: 2,
    }),
    events: [
      { kind: 'buy', title: 'Acquisto', detail: '18 nov · +0,010 ETH', amount: 31.2 },
      { kind: 'buy', title: 'Acquisto', detail: '2 set · +0,012 ETH', amount: 37.2 },
      { kind: 'buy', title: 'Acquisto', detail: '14 apr · +0,020 ETH', amount: 60.0 },
    ],
  },
  {
    id: 'sol-kraken',
    platformId: 'kraken',
    name: 'Solana',
    glyph: 'S',
    instrumentId: 'sol',
    supporting: '0,45 SOL · Staking',
    heroLine: '0,45 SOL · Staking · Kraken',
    value: 62.1,
    invested: 70.2,
    metrics: [
      { label: 'Prezzo medio', value: '156 €/SOL' },
      { label: 'Prezzo attuale', value: '138 €/SOL' },
    ],
    targetPct: 0.5,
    history: buildHistory(62.1, 70.2, {
      start: { '3m': 71.4, '1a': 48.0, tutto: 45.0 },
      investedStart: { '3m': 70.2, '1a': 46.8, tutto: 46.8 },
      vol: 0.07,
      seed: 3,
    }),
    events: [
      { kind: 'interest', title: 'Ricompensa staking', detail: '1 dic · +0,002 SOL', amount: 0.28 },
      { kind: 'buy', title: 'Acquisto', detail: '20 giu · +0,15 SOL', amount: 23.4 },
      { kind: 'buy', title: 'Acquisto', detail: '9 feb · +0,30 SOL', amount: 46.8 },
    ],
  },
  {
    id: 'link-kraken',
    platformId: 'kraken',
    name: 'Chainlink',
    glyph: 'L',
    supporting: '2,8 LINK · Spot',
    heroLine: '2,8 LINK · Spot · Kraken',
    value: 37.42,
    invested: 33.6,
    metrics: [
      { label: 'Prezzo medio', value: '12,00 €/LINK' },
      { label: 'Prezzo attuale', value: '13,36 €/LINK' },
    ],
    targetPct: 0.3,
    history: buildHistory(37.42, 33.6, {
      start: { '3m': 31.8, '1a': 22.1, tutto: 22.1 },
      investedStart: { '3m': 33.6, '1a': 24.0, tutto: 24.0 },
      vol: 0.06,
      seed: 4,
    }),
    events: [
      { kind: 'buy', title: 'Acquisto', detail: '7 ago · +0,8 LINK', amount: 9.6 },
      { kind: 'buy', title: 'Acquisto', detail: '11 gen · +2,0 LINK', amount: 24.0 },
    ],
  },
  {
    id: 'vwce-tr',
    platformId: 'trade-republic',
    name: 'FTSE All-World',
    glyph: 'W',
    instrumentId: 'vwce',
    supporting: '61,2 quote · VWCE · Deposito',
    heroLine: '61,2 quote · VWCE · Trade Republic',
    value: 5192,
    invested: 4485,
    metrics: [
      { label: 'Prezzo medio', value: '73,28 €/quota' },
      { label: 'Prezzo attuale', value: '84,84 €/quota' },
    ],
    targetPct: 43.6,
    history: buildHistory(5192, 4485, {
      start: { '3m': 4890, '1a': 4120, tutto: 1000 },
      investedStart: { '3m': 4385, '1a': 3685, tutto: 1000 },
      vol: 0.012,
      seed: 5,
    }),
    events: [
      { kind: 'buy', title: 'PAC mensile', detail: '2 dic · +1,18 quote', amount: 100 },
      { kind: 'buy', title: 'PAC mensile', detail: '2 nov · +1,21 quote', amount: 100 },
      { kind: 'buy', title: 'Acquisto', detail: '15 ott · +6,0 quote', amount: 498.6 },
      { kind: 'buy', title: 'PAC mensile', detail: '2 ott · +1,22 quote', amount: 100 },
    ],
  },
  {
    id: 'ispy-tr',
    platformId: 'trade-republic',
    name: 'Cybersecurity',
    glyph: 'C',
    supporting: '62 quote · ISPY · PAC',
    heroLine: '62 quote · ISPY · Trade Republic',
    value: 424.3,
    invested: 396,
    metrics: [
      { label: 'Prezzo medio', value: '6,39 €/quota' },
      { label: 'Prezzo attuale', value: '6,84 €/quota' },
    ],
    targetPct: 3.4,
    history: buildHistory(424.3, 396, {
      start: { '3m': 371.5, '1a': 214.0, tutto: 50 },
      investedStart: { '3m': 346, '1a': 196, tutto: 50 },
      vol: 0.025,
      seed: 6,
    }),
    events: [
      { kind: 'buy', title: 'PAC mensile', detail: '2 dic · +7,4 quote', amount: 50 },
      { kind: 'buy', title: 'PAC mensile', detail: '2 nov · +7,9 quote', amount: 50 },
      { kind: 'buy', title: 'PAC mensile', detail: '2 ott · +8,1 quote', amount: 50 },
    ],
  },
  {
    id: 'grid-tr',
    platformId: 'trade-republic',
    name: 'Smart Grid',
    glyph: 'G',
    supporting: '9,8 quote · GRID · PAC',
    heroLine: '9,8 quote · GRID · Trade Republic',
    value: 361.9,
    invested: 340,
    metrics: [
      { label: 'Prezzo medio', value: '34,69 €/quota' },
      { label: 'Prezzo attuale', value: '36,93 €/quota' },
    ],
    targetPct: 3,
    history: buildHistory(361.9, 340, {
      start: { '3m': 318.4, '1a': 196.0, tutto: 40 },
      investedStart: { '3m': 300, '1a': 180, tutto: 40 },
      vol: 0.025,
      seed: 7,
    }),
    events: [
      { kind: 'buy', title: 'PAC mensile', detail: '2 dic · +1,08 quote', amount: 40 },
      { kind: 'buy', title: 'PAC mensile', detail: '2 nov · +1,12 quote', amount: 40 },
      { kind: 'buy', title: 'PAC mensile', detail: '2 ott · +1,15 quote', amount: 40 },
    ],
  },
  {
    id: 'spese-revolut',
    platformId: 'revolut',
    name: 'Spese mensili',
    glyph: '€',
    supporting: 'Conto corrente · EUR',
    heroLine: 'Conto corrente · EUR · Revolut',
    value: 2546,
    invested: 2546,
    cash: true,
    metrics: [
      { label: 'Entrate del mese', value: '€ 2.180' },
      { label: 'Uscite del mese', value: '€ 1.412' },
    ],
    targetPct: 20,
    history: {
      '3m': { valore: wave(2310, 2546, 10, 260, 8), versato: [] },
      '1a': { valore: wave(1980, 2546, 12, 300, 9), versato: [] },
      tutto: { valore: wave(1850, 2546, 12, 280, 10), versato: [] },
    },
    events: [
      { kind: 'deposit', title: 'Stipendio', detail: '27 nov · entrata', amount: 2180 },
      { kind: 'withdraw', title: 'Trasferimento', detail: '28 nov · verso Risparmio', amount: -200 },
      { kind: 'update', title: 'Saldo aggiornato', detail: '1 dic · PSD2', amount: 2546 },
    ],
  },
  {
    id: 'risparmio-revolut',
    platformId: 'revolut',
    name: 'Risparmio',
    glyph: '%',
    supporting: 'Conto deposito 2,25% · Salvadanaio',
    heroLine: 'Conto deposito 2,25% · Revolut',
    value: 2134,
    invested: 2090,
    metrics: [
      { label: 'Tasso lordo', value: '2,25%' },
      { label: 'Interessi maturati', value: '€ 44,00' },
    ],
    targetPct: 17,
    history: buildHistory(2134, 2090, {
      start: { '3m': 1912, '1a': 1240, tutto: 300 },
      investedStart: { '3m': 1890, '1a': 1230, tutto: 300 },
      vol: 0.002,
      seed: 11,
    }),
    events: [
      { kind: 'interest', title: 'Interessi', detail: '1 dic · 2,25% lordo', amount: 3.9 },
      { kind: 'deposit', title: 'Versamento', detail: '28 nov · da Spese mensili', amount: 200 },
      { kind: 'interest', title: 'Interessi', detail: '1 nov · 2,25% lordo', amount: 3.6 },
    ],
  },
];

export function findPosition(id: string | null | undefined): Position | undefined {
  return POSITIONS.find((p) => p.id === id);
}
