/** Small view helpers shared by the plan screens (labels, dates, colours). */
import { formatDate } from '@angular/common';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { formatPercent } from '../../../shared/format';
import { InstrumentDto, PlanItemDto, PlanItemKind, PlanListItemDto, PlatformDto } from './plans.dto';

const LOCALE = 'it-IT';

/** `2026-03-01` → "1 mar 2026". */
export function shortDate(iso: string): string {
  return formatDate(iso, 'd MMM y', LOCALE);
}

/** `2026-03-01` → "mar 2026". */
export function shortMonth(iso: string): string {
  return formatDate(iso, 'MMM y', LOCALE);
}

/** `2027-01-01` → "1 gennaio 2027". */
export function longDate(iso: string): string {
  return formatDate(iso, 'd MMMM y', LOCALE);
}

/** `YYYY-MM` (or a full date) → "dicembre". */
export function monthName(month: string): string {
  return formatDate(`${month.slice(0, 7)}-01`, 'MMMM', LOCALE);
}

/** The current month as `YYYY-MM`. */
export function currentMonth(): string {
  return formatDate(new Date(), 'yyyy-MM', LOCALE);
}

/** Italian input ("1.250,5", "12,5", "30") → number; `null` when empty or not a number. */
export function parseNumber(text: string): number | null {
  const cleaned = text.replace(/[^\d.,-]/g, '');
  if (!cleaned) return null;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : /^\d{1,3}(\.\d{3})+$/.test(cleaned)
      ? cleaned.replace(/\./g, '')
      : cleaned;
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Percent with decimals only when needed: 38 → "38%", 0.6 → "0,6%". */
export function pctLabel(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return formatPercent(rounded, { decimals: Number.isInteger(rounded) ? 0 : 1 });
}

/** Category colour token from the API (`etf`) → CSS colour, as in `PortfolioStore`. */
export { categoryColor } from '../../../core/data/category-colors';

const SHAPES: ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf', 'flower'];

/** Shape drawn next to each portfolio category (4.5, 4.6), by its place in the account's category order. */
export function categoryShape(index: number): ShapeName {
  return SHAPES[index % SHAPES.length];
}

export const KIND_LABEL: Record<PlanItemKind, string> = {
  spending: 'Spese',
  savings: 'Risparmio',
  investment: 'Investimento',
  trading: 'Trading',
};

/** Row colours of the builder bar (4.2): investment rows cycle, spending/cash rows are neutral. */
const ROW_PALETTE = [
  'var(--mu-primary)',
  'var(--mu-primary-light)',
  'var(--mu-tertiary)',
  'var(--mu-secondary)',
  'var(--mu-amber)',
  'var(--mu-gold)',
];

export function rowColor(kind: PlanItemKind, index: number): string {
  return kind === 'spending' ? 'var(--mu-outline-variant)' : ROW_PALETTE[index % ROW_PALETTE.length];
}

/** Share of the monthly amount an item stands for, in points. */
export function itemPct(item: Pick<PlanItemDto, 'pct' | 'resolvedAmount'>, monthly: number): number {
  if (monthly > 0) return (item.resolvedAmount / monthly) * 100;
  return item.pct ?? 0;
}

const INSTRUMENT_KIND: Record<string, string> = {
  etf: 'ETF',
  etc: 'ETC',
  stock: 'Azione',
  bond: 'Obbligazione',
  crypto: 'Crypto',
  fund: 'Fondo',
};

export interface ItemCatalog {
  platforms: ReadonlyMap<string, PlatformDto>;
  instruments: ReadonlyMap<string, InstrumentDto>;
}

/** "ETF · VWCE · Trade Republic · PAC 2" (or "Risparmio · Revolut") from a plan item. */
export function itemDetail(
  item: Pick<PlanItemDto, 'kind' | 'instrumentId' | 'platformId' | 'pacDay'>,
  catalog: ItemCatalog,
): string {
  const instrument = item.instrumentId ? catalog.instruments.get(item.instrumentId) : undefined;
  const parts: string[] = instrument
    ? [INSTRUMENT_KIND[instrument.kind] ?? instrument.kind.toUpperCase(), instrument.ticker]
    : [KIND_LABEL[item.kind]];
  const platform = item.platformId ? catalog.platforms.get(item.platformId)?.name : undefined;
  if (platform) parts.push(platform);
  if (item.pacDay) parts.push(`PAC ${item.pacDay}`);
  return parts.join(' · ');
}

/** Lookup maps from the catalog resources' values. */
export function itemCatalog(platforms: readonly PlatformDto[], instruments: readonly InstrumentDto[]): ItemCatalog {
  return {
    platforms: new Map(platforms.map((p) => [p.id, p])),
    instruments: new Map(instruments.map((i) => [i.id, i])),
  };
}

/**
 * Scales category targets to sum exactly 100 (the server rejects anything else): 2 decimals each, the rounding
 * remainder on the largest one. `null` when everything is zero.
 */
export function targetsSumming100(
  targets: readonly { categoryId: string; targetPct: number }[],
): { categoryId: string; targetPct: number }[] | null {
  const total = targets.reduce((s, t) => s + t.targetPct, 0);
  if (total <= 0) return null;
  const out = targets.map((t) => ({ categoryId: t.categoryId, targetPct: Math.round((t.targetPct / total) * 10000) / 100 }));
  const diff = Math.round((100 - out.reduce((s, t) => s + t.targetPct, 0)) * 100) / 100;
  const largest = out.reduce((a, b) => (b.targetPct > a.targetPct ? b : a));
  largest.targetPct = Math.round((largest.targetPct + diff) * 100) / 100;
  return out;
}

/** "v3 · Crescita 2026". */
export function versionTitle(p: Pick<PlanListItemDto, 'number' | 'name'>): string {
  return `v${p.number} · ${p.name}`;
}
