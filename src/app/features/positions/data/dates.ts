/** Date helpers of the positions area (no shared relative-time helper exists yet). */

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const DAY_MS = 86_400_000;

/** Parses `YYYY-MM-DD` as a local date (avoids the UTC shift of `new Date('2026-12-03')`). */
export function parseDay(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Local date as `YYYY-MM-DD`. */
export function isoDay(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** "3 dic" */
export function shortDate(value: string | Date): string {
  const d = typeof value === 'string' ? (value.length <= 10 ? parseDay(value) : new Date(value)) : value;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Whole days between an instant and now. */
export function daysSince(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / DAY_MS));
}

/** "ora", "4 min fa", "3 ore fa", "ieri", "34 giorni fa". */
export function relativeTime(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'ora';
  if (minutes < 60) return `${minutes} min fa`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 ora fa' : `${hours} ore fa`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'ieri' : `${days} giorni fa`;
}

/** Today as typed in the 3.6 date field: "03/12/26". */
export function fieldDate(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(date.getDate())}/${p(date.getMonth() + 1)}/${String(date.getFullYear()).slice(2)}`;
}

/** "03/12/26" or "03/12/2026" → "2026-12-03"; `null` when invalid. */
export function parseFieldDate(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/.exec(text.trim());
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const date = new Date(year, Number(m[2]) - 1, Number(m[1]));
  if (date.getDate() !== Number(m[1]) || date.getMonth() !== Number(m[2]) - 1) return null;
  return isoDay(date);
}
