import type { BarListItem, FunnelStep, HeatmapCell } from '../../../shared/charts';
import { formatNumber } from '../../../shared/format';

/** 7.3 Attività dell'agente — mock data per period. */

export type ActivityRange = 'day' | 'week' | 'month';

export interface ActivityPeriod {
  readonly wakes: number;
  readonly articles: number;
  readonly notifications: number;
  /** Heatmap: rows = time of day, columns depend on the period. */
  readonly columns: readonly string[];
  readonly cells: readonly (readonly (HeatmapCell | null)[])[];
  readonly funnel: readonly FunnelStep[];
  readonly runs: readonly BarListItem[];
}

const P: HeatmapCell = { color: 'var(--mu-primary)', label: 'pianificata' };
const MK: HeatmapCell = { color: 'var(--mu-warning)', label: 'mercato' };
const S: HeatmapCell = { color: 'var(--mu-tertiary)', shape: 'round', label: 'da solo' };

export const ACTIVITY_A_HOURS = ['06', '12', '18', '24'];

export const ACTIVITY_A_LEGEND = [
  { color: 'var(--mu-primary)', label: 'Pianificata' },
  { color: 'var(--mu-warning)', label: 'Mercato' },
  { color: 'var(--mu-tertiary)', label: 'Da solo' },
];

function runs(notizie: number, mattino: number, solo: number, volatilita: number, macro: number): BarListItem[] {
  return [
    { label: 'Notizie', value: notizie, valueLabel: String(notizie) },
    { label: 'Mattino', value: mattino, valueLabel: String(mattino), color: 'var(--mu-primary-light)' },
    { label: 'Da solo', value: solo, valueLabel: String(solo), color: 'var(--mu-tertiary)' },
    { label: 'Volatilità', value: volatilita, valueLabel: String(volatilita), color: 'var(--mu-warning)' },
    { label: 'Macro', value: macro, valueLabel: String(macro), color: 'var(--mu-secondary)' },
  ];
}

function funnel(read: number, mine: number, impact: number, sent: number): FunnelStep[] {
  const n = (v: number) => formatNumber(v);
  return [
    { value: read, label: 'Articoli letti', display: n(read) },
    { value: mine, label: 'Sui tuoi asset', display: n(mine) },
    { value: impact, label: 'Impatto ≥ medio', display: n(impact) },
    { value: sent, display: n(sent) },
  ];
}

export const AGENT_A_ACTIVITY: Record<ActivityRange, ActivityPeriod> = {
  day: {
    wakes: 4,
    articles: 37,
    notifications: 1,
    columns: [':00', ':15', ':30', ':45'],
    cells: [
      [P, MK, null, null],
      [null, S, null, null],
      [null, null, P, null],
      [null, null, null, null],
    ],
    funnel: funnel(37, 6, 2, 1),
    runs: runs(1, 1, 1, 1, 0),
  },
  week: {
    wakes: 65,
    articles: 980,
    notifications: 4,
    columns: ['L', 'M', 'M', 'G', 'V', 'S', 'D'],
    cells: [
      [P, P, P, P, P, null, null],
      [MK, MK, S, MK, MK, null, P],
      [S, P, MK, MK, P, P, null],
      [P, MK, P, S, MK, null, null],
    ],
    funnel: funnel(980, 46, 9, 4),
    runs: runs(49, 7, 4, 2, 2),
  },
  month: {
    wakes: 262,
    articles: 4120,
    notifications: 15,
    columns: ['S1', 'S2', 'S3', 'S4'],
    cells: [
      [P, P, P, P],
      [MK, S, MK, MK],
      [MK, P, S, MK],
      [P, MK, P, S],
    ],
    funnel: funnel(4120, 190, 38, 15),
    runs: runs(198, 30, 15, 11, 8),
  },
};

export const AGENT_A_AI_COST = { spent: 2.6, limit: 3 };
