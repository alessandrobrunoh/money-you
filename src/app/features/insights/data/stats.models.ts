import type { MuTextTone } from '../../../shared/ui/tone/tone';

/** 2.3 Statistiche — view models. */

import type { AxisTick } from '../../../shared/charts';

/**
 * The history ranges of the API (`/portfolio/history?range=1m|3m|ytd|1y|all`): every figure comes from the server.
 * There is no 6-month range, so there is no "6M" button (a client-side cut would show a different gain than the API).
 */
export type StatsPeriod = '1m' | '3m' | 'ytd' | '1a' | 'tutto';

export interface StatsKpi {
  icon: string;
  label: string;
  value: string;
  sub: string;
  valueTone?: MuTextTone;
}

export interface StatsPeriodData {
  /** Hero title, e.g. "Rendimento ultimi 12 mesi". */
  title: string;
  /** Market gain over the period in euro (`history.gain`): new money excluded. */
  gain: number;
  /** Return over the period in % of the starting value (`history.returnPct`). */
  pct: number;
  /** Hero lines under the amount: what the figure means and what was paid in. */
  sub: string;
  paidLine: string;
  /** Portfolio value over the period. */
  value: number[];
  /** Cumulative paid-in capital over the period. */
  paid: number[];
  /** X-axis labels under the chart, each under its point (about 4, evenly spread in time). */
  ticks: AxisTick[];
  /** One tooltip title per point: the day, e.g. "lun 6 nov". */
  days: string[];
  /** The period's history is still loading (first load). */
  loading: boolean;
  /** The period's history failed to load. */
  error: boolean;
  /** The four KPI tiles under the hero (they follow the period too). */
  kpis: [StatsKpi, StatsKpi, StatsKpi, StatsKpi];
}

export const STATS_PERIOD_OPTIONS: { value: StatsPeriod; label: string }[] = [
  { value: '1m', label: '1M' },
  { value: '3m', label: '3M' },
  { value: 'ytd', label: 'YTD' },
  { value: '1a', label: '1A' },
  { value: 'tutto', label: 'Tutto' },
];

export const STATS_PERIOD_TITLE: Record<StatsPeriod, string> = {
  '1m': 'Rendimento ultimo mese',
  '3m': 'Rendimento ultimi 3 mesi',
  ytd: 'Rendimento da inizio anno',
  '1a': 'Rendimento ultimi 12 mesi',
  tutto: "Rendimento dall'inizio",
};

/** One line per term of the screen (H6): opened from the ⓘ in the top bar. */
export const STATS_GLOSSARY: { term: string; text: string }[] = [
  {
    term: 'Rendimento',
    text: 'Quanto è cresciuto il patrimonio per effetto del mercato, senza contare i soldi che hai versato.',
  },
  {
    term: 'Ultimo mese',
    text: 'Gli ultimi 30 giorni circa, da oggi indietro: non è il mese di calendario che vedi in Home.',
  },
  { term: 'YTD', text: 'Da inizio anno: dal 1° gennaio a oggi.' },
  {
    term: 'Rendimento ponderato',
    text: 'Il rendimento che conta ogni tratto di tempo allo stesso modo, così i versamenti a metà periodo non lo gonfiano.',
  },
  {
    term: 'Rendimento medio annuo',
    text: 'Il rendimento ponderato portato su un anno, come se fosse cresciuto sempre allo stesso ritmo.',
  },
  { term: 'Volatilità', text: 'Quanto oscilla il valore: più è alta, più sono ampi i su e giù.' },
  { term: 'Calo massimo', text: 'La discesa più forte da un massimo al minimo successivo, nel periodo scelto.' },
  {
    term: 'Rendimento per rischio',
    text: 'Rendimento medio annuo diviso per la volatilità (indice di Sharpe): sopra 1 è buono.',
  },
  {
    term: 'Aderenza al piano',
    text: 'Da 0 a 100, quanto la divisione del patrimonio è vicina ai target del piano.',
  },
];
