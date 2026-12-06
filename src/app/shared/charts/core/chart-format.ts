/** Italian number formatting used to build automatic `aria-label`s for charts. */

const numberFmt = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 });
const percentFmt = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });

/** `12480.5` → `12.480,5` */
export function formatNumber(value: number): string {
  return numberFmt.format(value).replace('-', '−');
}

/** `37.14` → `37,1%` */
export function formatPercent(value: number): string {
  return `${percentFmt.format(value).replace('-', '−')}%`;
}

/** Share of `value` in `total` as a 0–100 number (0 when total is 0). */
export function share(value: number, total: number): number {
  return total > 0 ? (value / total) * 100 : 0;
}
