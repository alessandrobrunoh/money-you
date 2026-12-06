import { formatNumber } from '../../../shared/format';

/** Local-time helpers for the agent screens (it-IT, the browser's time zone). */

const CLOCK = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const WEEKDAY_SHORT = new Intl.DateTimeFormat('it-IT', { weekday: 'short' });
const WEEKDAY_LONG = new Intl.DateTimeFormat('it-IT', { weekday: 'long' });
const DAY_MONTH = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });

const DAY_MS = 86_400_000;

function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase('it') + s.slice(1);
}

/** `HH:MM` in local time. */
export function clock(iso: string | Date): string {
  return CLOCK.format(typeof iso === 'string' ? new Date(iso) : iso);
}

/** Short weekday without the dot: "ven". */
export function weekdayShort(d: Date): string {
  return WEEKDAY_SHORT.format(d).replace('.', '');
}

/** Capitalised short weekday: "Ven". */
export function weekdayShortCap(d: Date): string {
  return capitalize(weekdayShort(d));
}

/** Capitalised long weekday: "Venerdì". */
export function weekdayLong(d: Date): string {
  return capitalize(WEEKDAY_LONG.format(d));
}

/** "8 dic". */
export function dayMonth(d: Date): string {
  return DAY_MONTH.format(d).replace('.', '');
}

/** Local midnight of the day containing `d`. */
export function startOfDay(d: Date = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes(), d.getSeconds());
}

/** Whole local days from today to `d` (0 = today, 1 = tomorrow, −1 = yesterday). */
export function dayOffset(d: Date, from: Date = new Date()): number {
  return Math.round((startOfDay(d).getTime() - startOfDay(from).getTime()) / DAY_MS);
}

/** The client's UTC offset in minutes (60 for CET), as `/agent/hub?tzOffsetMinutes=` wants it. */
export function tzOffsetMinutes(d: Date = new Date()): number {
  return -d.getTimezoneOffset();
}

/** RFC 3339 with the local offset (`2026-12-07T08:00:00+01:00`): the agent judges quiet hours in that offset. */
export function isoWithOffset(d: Date): string {
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  const off = tzOffsetMinutes(d);
  const sign = off >= 0 ? '+' : '-';
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(off / 60)}:${pad(off % 60)}`
  );
}

/** "Oggi 16:00", "Domani 07:00", "Dom 09:00". */
export function relativeClock(iso: string): string {
  const d = new Date(iso);
  const off = dayOffset(d);
  if (off === 0) return clock(d);
  if (off === 1) return `domani ${clock(d)}`;
  return `${weekdayShort(d)} ${clock(d)}`;
}

/** Run duration: "38 s", "1 min 3 s". */
export function runDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m} min ${rest} s` : `${m} min`;
}

/** Step duration with one decimal: "0,8 s", "18,4 s". */
export function stepDuration(ms: number): string {
  return `${formatNumber(Math.max(ms, 0) / 1000, { decimals: 1 })} s`;
}
