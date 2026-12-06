/** Italian date labels for chart axes and KPI captions (API dates are `YYYY-MM-DD` / `YYYY-MM`). */

const MONTH_SHORT = new Intl.DateTimeFormat('it-IT', { month: 'short' });
const MONTH_LONG = new Intl.DateTimeFormat('it-IT', { month: 'long' });

/** Local date from an ISO day or month, without the UTC shift of `Date.parse`. */
export function isoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** "gen", "dic". */
export function monthShort(iso: string): string {
  return MONTH_SHORT.format(isoDate(iso)).replace('.', '');
}

/** "gennaio". */
export function monthLong(iso: string): string {
  return MONTH_LONG.format(isoDate(iso));
}

/** "6 nov". */
export function dayMonth(iso: string): string {
  return `${isoDate(iso).getDate()} ${monthShort(iso)}`;
}

/** "apr 2026". */
export function monthYear(iso: string): string {
  return `${monthShort(iso)} ${isoDate(iso).getFullYear()}`;
}

/** "17 nov 2026". */
export function fullDay(iso: string): string {
  return `${dayMonth(iso)} ${isoDate(iso).getFullYear()}`;
}

/** First letter of the month, upper case ("G", "F"…), for bar labels. */
export function monthInitial(iso: string): string {
  return monthShort(iso).charAt(0).toUpperCase();
}

/** `YYYY-MM-DD` of today minus `months` months (local time). */
export function monthsAgo(months: number, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth() - months, from.getDate());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
