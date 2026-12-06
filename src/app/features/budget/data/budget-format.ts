import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { CostFrequencyDto, CostGroup } from './budget.dto';

/** Shapes cycled through list icons, in the mockups' order. */
export const SHAPE_CYCLE: readonly ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf', 'flower'];

export const shapeAt = (i: number): ShapeName => SHAPE_CYCLE[i % SHAPE_CYCLE.length];

/** Today's month as `YYYY-MM` (local time). */
export function currentMonthKey(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

/** `YYYY-MM-DD` or `YYYY-MM` as a local date (no timezone shift). */
export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

const MONTH_LONG = new Intl.DateTimeFormat('it-IT', { month: 'long' });
const MONTH_SHORT = new Intl.DateTimeFormat('it-IT', { month: 'short' });

/** Month name, lower case: `monthName(12)` → `"dicembre"`. */
export function monthName(month: number): string {
  return MONTH_LONG.format(new Date(2000, month - 1, 1));
}

/** Short month name: `monthShort(1)` → `"gen"`. */
export function monthShort(month: number): string {
  return MONTH_SHORT.format(new Date(2000, month - 1, 1)).replace('.', '');
}

/** Name of the month of a `YYYY-MM[-DD]` key: `"dicembre"`. */
export function monthNameOf(key: string): string {
  return monthName(parseIsoDate(key).getMonth() + 1);
}

/** `"15 dic 2026"`. */
export function formatShortDate(iso: string): string {
  const d = parseIsoDate(iso);
  return `${d.getDate()} ${monthShort(d.getMonth() + 1)} ${d.getFullYear()}`;
}

/** `"gen 2030"`. */
export function formatMonthYear(iso: string): string {
  const d = parseIsoDate(iso);
  return `${monthShort(d.getMonth() + 1)} ${d.getFullYear()}`;
}

/** `"16 dicembre"`. */
export function formatDayMonth(d: Date): string {
  return `${d.getDate()} ${monthName(d.getMonth() + 1)}`;
}

export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Italian list: `["a", "b", "c"]` → `"a, b e c"`. */
export function joinIt(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

export const COST_GROUP_LABEL: Record<CostGroup, string> = {
  home: 'Casa',
  utilities: 'Bollette',
  subscriptions: 'Abbonamenti',
  insurance: 'Assicurazioni',
  loans: 'Prestiti',
  taxes: 'Tasse',
  investing: 'Investimenti',
  other: 'Altro',
};

/** Lower-case words for the "Costi fissi" summary line ("Affitto, bollette, rate, tasse"). */
export const COST_GROUP_WORD: Record<CostGroup, string> = {
  home: 'affitto',
  utilities: 'bollette',
  subscriptions: 'abbonamenti',
  insurance: 'assicurazioni',
  loans: 'rate',
  taxes: 'tasse',
  investing: 'commissioni',
  other: 'altro',
};

export const FREQUENCY_LABEL: Record<CostFrequencyDto, string> = {
  monthly: 'Mensile',
  bimonthly: 'Bimestrale',
  quarterly: 'Trimestrale',
  semiannual: 'Semestrale',
  annual: 'Annuale',
};

/** Parses Italian-formatted numbers typed by the user ("12.480", "6,5% / anno", "€ 1.000"). */
export function parseItNumber(text: string): number | null {
  const cleaned = text.replace(/[^\d.,-]/g, '');
  if (!cleaned) return null;
  let normalized: string;
  if (cleaned.includes(',')) normalized = cleaned.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) normalized = cleaned.replace(/\./g, '');
  else normalized = cleaned;
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Next date (today included) a non-monthly cost falls due, from its months and day. */
export function nextDueDate(dueMonths: readonly number[], dueDay: number | null, today = new Date()): Date | null {
  if (dueMonths.length === 0) return null;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (let y = today.getFullYear(); y <= today.getFullYear() + 1; y++) {
    for (const m of [...dueMonths].sort((a, b) => a - b)) {
      const last = new Date(y, m, 0).getDate();
      const d = new Date(y, m - 1, Math.min(dueDay ?? last, last));
      if (d >= start) return d;
    }
  }
  return null;
}
