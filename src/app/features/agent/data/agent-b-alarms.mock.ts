/** Who scheduled a wake-up (7.10 badge). */
export type AlarmSource = 'agent' | 'rule';

/** One day of the 7.10 strip. */
export interface AlarmDay {
  /** Index from today (0 = today). */
  offset: number;
  /** Short weekday ("VEN"). */
  dow: string;
  /** Capitalised short weekday for list rows ("Ven"). */
  dowShort: string;
  /** Full weekday for the list header ("Venerdì"). */
  dowLong: string;
  date: number;
}

/** A scheduled agent wake-up (7.10). */
export interface Alarm {
  id: string;
  /** Day offset from today. */
  day: number;
  time: string;
  title: string;
  detail: string;
  source: AlarmSource;
}

export const ALARM_DAYS: readonly AlarmDay[] = [
  { offset: 0, dow: 'VEN', dowShort: 'Ven', dowLong: 'Venerdì', date: 5 },
  { offset: 1, dow: 'SAB', dowShort: 'Sab', dowLong: 'Sabato', date: 6 },
  { offset: 2, dow: 'DOM', dowShort: 'Dom', dowLong: 'Domenica', date: 7 },
  { offset: 3, dow: 'LUN', dowShort: 'Lun', dowLong: 'Lunedì', date: 8 },
  { offset: 4, dow: 'MAR', dowShort: 'Mar', dowLong: 'Martedì', date: 9 },
  { offset: 5, dow: 'MER', dowShort: 'Mer', dowLong: 'Mercoledì', date: 10 },
  { offset: 6, dow: 'GIO', dowShort: 'Gio', dowLong: 'Giovedì', date: 11 },
];

export const ALARMS: readonly Alarm[] = [
  { id: 'btc', day: 0, time: '16:00', title: 'Ricontrolla Bitcoin', detail: 'Se scende sotto 9.800 €', source: 'agent' },
  { id: 'usa', day: 0, time: '18:30', title: 'Chiusura mercati USA', detail: 'Riepilogo serale', source: 'rule' },
  { id: 'weekly', day: 2, time: '09:00', title: 'Briefing settimanale', detail: 'Report n° 49', source: 'rule' },
  { id: 'nvda', day: 3, time: '08:00', title: 'Earnings NVIDIA', detail: "Prima dell'apertura", source: 'agent' },
  { id: 'bce', day: 6, time: '14:15', title: 'Decisione BCE', detail: 'Tassi di interesse', source: 'agent' },
  { id: 'cpi', day: 6, time: '14:30', title: 'CPI USA', detail: 'Inflazione di novembre', source: 'agent' },
];

/** Daily / monthly limits shown in the "Limiti" card. */
export const ALARM_LIMITS = {
  wakesToday: 4,
  wakesMax: 8,
  aiSpend: 0.42,
  aiBudget: 3,
  quietFrom: '23:00',
  quietTo: '07:00',
} as const;
