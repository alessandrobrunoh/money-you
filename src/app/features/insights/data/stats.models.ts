import type { MuTextTone } from '../../../shared/ui/tone/tone';

/** 2.3 Statistiche — view models. */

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
  /** Gain over the period in euro, net of new money. */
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

export const STATS_PERIOD_TITLE: Record<StatsPeriod, string> = {
  '1m': 'Rendimento 1 mese',
  '6m': 'Rendimento 6 mesi',
  '1a': 'Rendimento 12 mesi',
  tutto: "Rendimento dall'inizio",
};
