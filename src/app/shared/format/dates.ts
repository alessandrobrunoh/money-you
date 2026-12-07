/**
 * Italian date formatting used across Money You. Always the browser's local time zone, never UTC.
 *
 * Rules:
 * - the year appears only when it is not the current year: `3 dic`, `3 dic 2025`
 * - weekdays are lowercase and always come with the day number, so "mar" can't be read as March: `mar 8 dic, 07:00`
 * - times are 24-hour `07:00`
 * - dates typed in fields use four-digit years: `03/12/2026`
 * - `YYYY-MM-DD` strings are calendar days and are parsed as local dates (no UTC shift)
 *
 * @example
 * formatDay('2026-12-03')                  // "3 dic"         (current year)
 * formatDay('2025-12-03')                  // "3 dic 2025"
 * formatDay('2026-12-03', { month: 'long' }) // "3 dicembre"
 * formatMonth('2026-11-01')                // "nov"           ("nov 2025" in another year)
 * formatMonth('2026-11-01', { month: 'long' }) // "novembre"
 * formatTime('2026-12-07T06:00:00Z')       // "07:00"         (CET)
 * formatDateTime('2026-12-08T06:00:00Z')   // "mar 8 dic, 07:00"
 * formatWhen('2026-12-07T15:00:00Z')       // "oggi 16:00" · "domani 07:00" · "ieri 19:00" · "mar 8 dic, 07:00"
 * formatAgo('2026-12-07T11:58:00Z')        // "ora" · "12 min fa" · "3 ore fa" · "ieri" · "4 giorni fa" · "3 dic"
 * formatFieldDate(new Date())              // "07/12/2026"
 */

export type DateInput = string | number | Date;

export interface DayFormatOptions {
  /** `short` (`dic`, default) or `long` (`dicembre`). */
  month?: 'short' | 'long';
  /** `auto` (default: only when it is not the current year), `always` or `never`. */
  year?: 'auto' | 'always' | 'never';
  /** Prefix the weekday (`mar 8 dic`). Default false. */
  weekday?: boolean;
}

const MONTHS_SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const MONTHS_LONG = [
  'gennaio',
  'febbraio',
  'marzo',
  'aprile',
  'maggio',
  'giugno',
  'luglio',
  'agosto',
  'settembre',
  'ottobre',
  'novembre',
  'dicembre',
];
const WEEKDAYS_SHORT = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** A `Date` from an ISO string, a timestamp or a Date. `YYYY-MM-DD` and `YYYY-MM` are local calendar days. */
export function toDate(value: DateInput): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  const day = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, day[3] ? Number(day[3]) : 1);
  return new Date(value);
}

/** Local calendar day as `YYYY-MM-DD` (for APIs and `<input type="date">`). */
export function isoDay(value: DateInput = new Date()): string {
  const d = toDate(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function withYear(d: Date, year: DayFormatOptions['year'] = 'auto', now = new Date()): boolean {
  return year === 'always' || (year !== 'never' && d.getFullYear() !== now.getFullYear());
}

/** `3 dic`, `3 dic 2025`, `mar 8 dic`, `3 dicembre`. */
export function formatDay(value: DateInput, opts: DayFormatOptions = {}): string {
  const d = toDate(value);
  const month = (opts.month === 'long' ? MONTHS_LONG : MONTHS_SHORT)[d.getMonth()];
  const weekday = opts.weekday ? `${WEEKDAYS_SHORT[d.getDay()]} ` : '';
  const year = withYear(d, opts.year) ? ` ${d.getFullYear()}` : '';
  return `${weekday}${d.getDate()} ${month}${year}`;
}

/** `nov`, `nov 2025`, `novembre`, `novembre 2025` (year rule as `formatDay`). */
export function formatMonth(value: DateInput, opts: Omit<DayFormatOptions, 'weekday'> = {}): string {
  const d = toDate(value);
  const month = (opts.month === 'long' ? MONTHS_LONG : MONTHS_SHORT)[d.getMonth()];
  return withYear(d, opts.year) ? `${month} ${d.getFullYear()}` : month;
}

/** `07:00`, local time. */
export function formatTime(value: DateInput): string {
  const d = toDate(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `mar 8 dic, 07:00` (`mar 8 dic 2025, 07:00` in another year). */
export function formatDateTime(value: DateInput, opts: Pick<DayFormatOptions, 'year' | 'weekday'> = {}): string {
  return `${formatDay(value, { weekday: opts.weekday ?? true, year: opts.year })}, ${formatTime(value)}`;
}

/** Whole local days from `from` (default today) to `value`: 0 today, 1 tomorrow, −1 yesterday. */
export function dayOffset(value: DateInput, from: DateInput = new Date()): number {
  const a = toDate(value);
  const b = toDate(from);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((start(a) - start(b)) / DAY_MS);
}

/** A moment near today, for schedules: `oggi 16:00`, `domani 07:00`, `ieri 19:00`, else `mar 8 dic, 07:00`. */
export function formatWhen(value: DateInput, now: DateInput = new Date()): string {
  const off = dayOffset(value, now);
  if (off === 0) return `oggi ${formatTime(value)}`;
  if (off === 1) return `domani ${formatTime(value)}`;
  if (off === -1) return `ieri ${formatTime(value)}`;
  return formatDateTime(value);
}

/** A past moment: `ora`, `12 min fa`, `1 ora fa`, `3 ore fa`, `ieri`, `4 giorni fa`, then `3 dic` (`3 dic 2025`). */
export function formatAgo(value: DateInput, now: DateInput = new Date()): string {
  const d = toDate(value);
  const minutes = Math.floor((toDate(now).getTime() - d.getTime()) / 60_000);
  if (minutes < 1) return 'ora';
  if (minutes < 60) return `${minutes} min fa`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 ora fa' : `${hours} ore fa`;
  const days = -dayOffset(d, now);
  if (days <= 1) return 'ieri';
  if (days < 7) return `${days} giorni fa`;
  return formatDay(d);
}

/** Date for a text field: `07/12/2026` (four-digit year). */
export function formatFieldDate(value: DateInput = new Date()): string {
  const d = toDate(value);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** `07/12/2026` or `07/12/26` → `2026-12-07`; `null` when it is not a real date. */
export function parseFieldDate(text: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text.trim());
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const date = new Date(year, Number(m[2]) - 1, Number(m[1]));
  if (date.getDate() !== Number(m[1]) || date.getMonth() !== Number(m[2]) - 1) return null;
  return isoDay(date);
}
