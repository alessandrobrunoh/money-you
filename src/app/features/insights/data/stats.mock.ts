import type { BarDatum, BarListItem, HeatTile } from '../../../shared/charts';
import { formatNumber } from '../../../shared/format';
import type { MuTextTone } from '../../../shared/ui/tone/tone';

/** 2.3 Statistiche — mock data (numbers copied from the mockup, other periods invented to match). */

export type StatsPeriod = '1m' | '6m' | '1a' | 'tutto';

export interface StatsKpi {
  icon: string;
  label: string;
  value: string;
  sub: string;
  valueTone?: MuTextTone;
}

export interface StatsPeriodData {
  /** Hero title, e.g. "Rendimento 12 mesi". */
  title: string;
  /** Gain over the period in euro. */
  gain: number;
  /** Return over the period in %. */
  pct: number;
  /** Money paid in over the period (hero subtitle). */
  paidIn: number;
  /** Portfolio value over the period. */
  value: number[];
  /** Cumulative paid-in capital over the period. */
  paid: number[];
  /** X-axis labels under the chart. */
  axis: string[];
  /** The four KPI tiles under the hero (they follow the period too). */
  kpis: [StatsKpi, StatsKpi, StatsKpi, StatsKpi];
}

export const STATS_PERIOD_OPTIONS: { value: StatsPeriod; label: string }[] = [
  { value: '1m', label: '1M' },
  { value: '6m', label: '6M' },
  { value: '1a', label: '1A' },
  { value: 'tutto', label: 'Tutto' },
];

const linear = (from: number, to: number, n: number) =>
  Array.from({ length: n }, (_, i) => Math.round(from + ((to - from) * i) / (n - 1)));

const SAVINGS: StatsKpi = { icon: 'savings', label: 'Tasso di risparmio', value: '38%', sub: 'del reddito netto' };

export const STATS_PERIODS: Record<StatsPeriod, StatsPeriodData> = {
  '1m': {
    title: 'Rendimento 1 mese',
    gain: 312,
    pct: 2.6,
    paidIn: 1000,
    value: [12168, 12210, 12185, 12260, 12232, 12301, 12355, 12318, 12390, 12422, 12405, 12480],
    paid: linear(12110, 12230, 12),
    axis: ['6 nov', '13 nov', '20 nov', '27 nov', '6 dic'],
    kpis: [
      { icon: 'trending_up', label: 'Rendimento mese', value: '+2,6%', sub: 'TWR, al netto dei versamenti', valueTone: 'success' },
      { icon: 'ssid_chart', label: 'Volatilità', value: '9,8%', sub: 'annualizzata' },
      { icon: 'trending_down', label: 'Max drawdown', value: '−1,4%', sub: '17 nov 2026', valueTone: 'error' },
      { ...SAVINGS, value: '41%' },
    ],
  },
  '6m': {
    title: 'Rendimento 6 mesi',
    gain: 742,
    pct: 6.3,
    paidIn: 5600,
    value: [11590, 11480, 11720, 11860, 11640, 11910, 12050, 11980, 12160, 12240, 12190, 12360, 12480],
    paid: linear(11520, 11960, 13),
    axis: ['giu', 'lug', 'set', 'ott', 'dic'],
    kpis: [
      { icon: 'trending_up', label: 'Rendimento annuo', value: '+12,9%', sub: 'TWR, al netto dei versamenti', valueTone: 'success' },
      { icon: 'ssid_chart', label: 'Volatilità', value: '11,7%', sub: 'annualizzata' },
      { icon: 'trending_down', label: 'Max drawdown', value: '−4,3%', sub: 'ago 2026', valueTone: 'error' },
      { ...SAVINGS, value: '39%' },
    ],
  },
  '1a': {
    title: 'Rendimento 12 mesi',
    gain: 1280,
    pct: 11.4,
    paidIn: 11200,
    value: [10130, 10859, 10481, 11400, 9941, 11237, 11589, 11967, 11589, 12156, 12345, 12480],
    paid: linear(10157, 11940, 12),
    axis: ['gen', 'apr', 'lug', 'ott', 'dic'],
    kpis: [
      { icon: 'trending_up', label: 'Rendimento annuo', value: '+9,8%', sub: 'TWR, al netto dei versamenti', valueTone: 'success' },
      { icon: 'ssid_chart', label: 'Volatilità', value: '12,4%', sub: 'annualizzata' },
      { icon: 'trending_down', label: 'Max drawdown', value: '−8,1%', sub: 'apr 2026', valueTone: 'error' },
      SAVINGS,
    ],
  },
  tutto: {
    title: "Rendimento dall'inizio",
    gain: 2140,
    pct: 20.7,
    paidIn: 10340,
    value: [1000, 1650, 2380, 2900, 3720, 4310, 5080, 5590, 6420, 7130, 7650, 8520, 9210, 9940, 10480, 11230, 11760, 12480],
    paid: [1000, 1600, 2200, 2780, 3360, 3940, 4520, 5100, 5680, 6260, 6840, 7420, 8000, 8580, 9160, 9740, 10040, 10340],
    axis: ['mar 22', '2023', '2024', '2025', '2026'],
    kpis: [
      { icon: 'trending_up', label: 'Rendimento annuo', value: '+7,4%', sub: 'CAGR da marzo 2022', valueTone: 'success' },
      { icon: 'ssid_chart', label: 'Volatilità', value: '13,8%', sub: 'annualizzata' },
      { icon: 'trending_down', label: 'Max drawdown', value: '−11,2%', sub: 'apr 2025', valueTone: 'error' },
      { ...SAVINGS, value: '35%', sub: 'media dal 2022' },
    ],
  },
};

const MONTH_INITIALS = ['G', 'F', 'M', 'A', 'M', 'G', 'L', 'A', 'S', 'O', 'N', 'D'];

/** Versamenti mensili (plan 1.000 €): months under plan in tertiary. */
export const STATS_DEPOSITS: BarDatum[] = [1000, 1000, 1000, 1000, 700, 1000, 1000, 1000, 600, 1000, 800, 1000].map((value, i) => ({
  label: MONTH_INITIALS[i],
  value,
  color: value < 1000 ? 'var(--mu-tertiary)' : undefined,
}));

/** "Rischio e rendimento" tiles (all-time, independent of the period). */
export const STATS_RISK_KPIS: StatsKpi[] = [
  { icon: '', label: 'Sharpe ratio', value: '0,71', sub: 'rischio/rendimento' },
  { icon: '', label: 'Max drawdown', value: '−11,2%', sub: 'apr 2025 · recuperato in 94 g', valueTone: 'error' },
  { icon: '', label: "CAGR dall'inizio", value: '+7,4%', sub: 'da marzo 2022', valueTone: 'success' },
  { icon: '', label: 'Mesi positivi', value: '68%', sub: '23 su 34' },
  { icon: '', label: 'Mese migliore', value: '+4,6%', sub: 'nov 2024', valueTone: 'success' },
  { icon: '', label: 'Mese peggiore', value: '−5,1%', sub: 'apr 2025', valueTone: 'error' },
];

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

/** "+1,8", "−0,6", "+2" (integers without decimals, as in the mockup). */
const heatText = (v: number) => formatNumber(v, { decimals: Number.isInteger(v) ? 0 : 1, signed: true });

const toTiles = (values: number[]): HeatTile[] =>
  values.map((value, i) => ({ label: MONTHS[i], value, display: heatText(value) }));

/** Rendimenti mensili per year (% per month). 2025 is the mockup. */
export const STATS_MONTHLY_RETURNS: Record<string, HeatTile[]> = {
  '2026': toTiles([1.2, 0.4, -2.1, -4.3, 2.8, 1.5, 0.7, 1.9, -0.8, 2.2, 1.1, 0.6]),
  '2025': toTiles([1.8, -0.6, 2.4, -5.1, 3.2, 1.1, 0.4, -1.2, 2, 1.6, 0.9, -0.3]),
  '2024': toTiles([0.9, 2.1, 1.4, -1.8, 0.6, 1.9, -0.4, -2.2, 1.2, 0.3, 4.6, 1.5]),
  '2023': toTiles([3.1, -1.4, 0.8, 1.2, -0.2, 2.6, 1.7, -1.9, -2.8, -1.1, 3.9, 2.4]),
};

export const STATS_YEAR_OPTIONS = ['2026', '2025', '2024', '2023'].map((y) => ({ value: y, label: y }));

/** Dal lordo al netto, ultimi 12 mesi. */
export const STATS_GROSS_TO_NET: BarListItem[] = [
  { label: 'Guadagno lordo', value: 1280, valueLabel: '+€ 1280', tone: 'primary' },
  { label: 'Costi ETF (TER)', value: -31, valueLabel: '−€ 31' },
  { label: 'Commissioni broker', value: -24, valueLabel: '−€ 24' },
  { label: 'Bollo e Tobin', value: -33, valueLabel: '−€ 33' },
  { label: 'Tasse realizzate', value: -118, valueLabel: '−€ 118' },
  { label: 'Guadagno netto', value: 1074, valueLabel: '+€ 1074', color: 'var(--mu-success)', tone: 'success' },
];

/** Chi ha fatto il rendimento (contribution per category). */
export const STATS_CONTRIBUTIONS: BarListItem[] = [
  { label: 'ETF core', value: 820, valueLabel: '+€ 820', color: 'var(--mu-cat-etf)' },
  { label: 'Crypto', value: 210, valueLabel: '+€ 210', color: 'var(--mu-cat-crypto)' },
  { label: 'Tematici', value: 190, valueLabel: '+€ 190', color: 'var(--mu-cat-thematic)' },
  { label: 'Liquidità', value: 97, valueLabel: '+€ 97', color: 'var(--mu-cat-cash)' },
  { label: 'Trading', value: -37, valueLabel: '−€ 37' },
];
