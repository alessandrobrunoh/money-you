import { MuTone } from '../../../shared/ui/tone/tone';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** Kind of an archived agent report (7.7 filter chips). */
export type ReportKind = 'weekly' | 'morning' | 'special';

/** One archived report row (7.7). */
export interface ArchivedReport {
  id: string;
  kind: ReportKind;
  /** Short badge in the leading shape ("N° 48", "MAT", "SPE"). */
  badge: string;
  title: string;
  period: string;
  shape: ShapeName;
}

/** Something the agent has learned about the user (7.7 "Cosa ha imparato"). */
export interface Learning {
  id: string;
  text: string;
  icon: string;
  shape: ShapeName;
  tone: MuTone;
}

/** Prediction accuracy summary (7.7 hero). */
export const PREDICTION_ACCURACY = {
  hits: 34,
  total: 48,
  /** Monthly hit rate, gen → dic. */
  history: [44, 49, 54, 52, 60, 63, 61, 67, 69, 68, 72, 74],
  labels: ['gen', 'giu', 'dic'],
} as const;

export const LEARNINGS: readonly Learning[] = [
  { id: 'short', text: 'Preferisci report del mattino brevi', icon: 'short_text', shape: 'leaf', tone: 'secondary' },
  { id: 'nosell', text: 'Non vendi mai per ribilanciare', icon: 'block', shape: 'gem', tone: 'secondary' },
  { id: 'btc', text: 'Sopravvalutava i rally di Bitcoin: ora è più cauto', icon: 'trending_down', shape: 'clover', tone: 'tertiary' },
];

export const REPORT_FILTERS: readonly { value: ReportKind | 'all'; label: string }[] = [
  { value: 'all', label: 'Tutti' },
  { value: 'weekly', label: 'Settimanali' },
  { value: 'morning', label: 'Mattino' },
  { value: 'special', label: 'Speciali' },
];

export const ARCHIVED_REPORTS: readonly ArchivedReport[] = [
  { id: 'w48', kind: 'weekly', badge: 'N° 48', title: 'Quasi tutto merito tuo', period: '1–7 dic', shape: 'cookie' },
  { id: 'm1205', kind: 'morning', badge: 'MAT', title: 'Occhio alla BCE alle 14:15', period: '5 dic', shape: 'square' },
  { id: 'w47', kind: 'weekly', badge: 'N° 47', title: 'Bitcoin vola, tu no', period: '24–30 nov', shape: 'circle' },
  { id: 's1128', kind: 'special', badge: 'SPE', title: 'Cosa significa il taglio BCE', period: '28 nov', shape: 'gem' },
  { id: 'w46', kind: 'weekly', badge: 'N° 46', title: 'Mese da record per gli ETF', period: '17–23 nov', shape: 'leaf' },
];

/** Route opened by a report row. */
export const REPORT_ROUTES: Record<ReportKind, string> = {
  weekly: '/agent/reports/weekly',
  morning: '/agent/reports/morning',
  special: '/agent/briefing',
};

/** Leading shape tone per report kind. */
export const REPORT_TONES: Record<ReportKind, { tone: MuTone; filled: boolean }> = {
  weekly: { tone: 'primary', filled: true },
  morning: { tone: 'warning', filled: false },
  special: { tone: 'tertiary', filled: false },
};
