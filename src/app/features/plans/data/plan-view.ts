/** Small view helpers shared by the plan screens (labels, dates, colours). */
import { formatDate } from '@angular/common';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTone } from '../../../shared/ui/tone/tone';
import { formatPercent } from '../../../shared/format';
import {
  InstrumentDto,
  PlanDiffDto,
  PlanItemDto,
  PlanItemKind,
  PlanListItemDto,
  PlanStatus,
  PlanSummaryDto,
  PlatformDto,
} from './plans.dto';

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

/** A version's status as a label and a tone: a state, not a gain or a loss. */
export const STATUS_VIEW: Record<PlanStatus, { label: string; tone: MuTone; icon: string }> = {
  draft: { label: 'Bozza', tone: 'neutral', icon: 'edit_note' },
  pending_approval: { label: 'Da approvare', tone: 'warning', icon: 'hourglass_top' },
  scheduled: { label: 'Programmato', tone: 'secondary', icon: 'event' },
  active: { label: 'Attivo', tone: 'success', icon: 'check_circle' },
  archived: { label: 'Archiviato', tone: 'neutral', icon: 'history' },
  rejected: { label: 'Rifiutato', tone: 'error', icon: 'block' },
  withdrawn: { label: 'Ritirato', tone: 'neutral', icon: 'undo' },
};

/** "mar 2026 – giu 2026", "dal mar 2026" or "" from a version's validity. */
export function versionPeriod(p: Pick<PlanSummaryDto, 'effectiveFrom' | 'effectiveTo'>): string {
  const from = p.effectiveFrom ? shortMonth(p.effectiveFrom) : null;
  const to = p.effectiveTo ? shortMonth(p.effectiveTo) : null;
  if (from && to) return `${from} – ${to}`;
  if (from) return `dal ${from}`;
  return to ? `fino a ${to}` : '';
}

export interface ItemChangeRow {
  label: string;
  /** Share of the monthly amount after the change, in points (1 decimal). */
  pct: number;
  /** Change of that share, in points (1 decimal). */
  delta: number;
}

/** Item flows of a diff: new share of the monthly amount and change in points, added and removed items included. */
export function itemChangeRows(d: PlanDiffDto): ItemChangeRow[] {
  const after = d.monthlyAmountAfter;
  const before = d.monthlyAmountBefore ?? 0;
  return [
    ...d.changed.map((c) => {
      const pct = itemPct(c.after, after);
      return {
        label: c.before.label !== c.after.label ? `${c.after.label} (era ${c.before.label})` : c.after.label,
        pct,
        delta: pct - itemPct(c.before, before),
      };
    }),
    ...d.added.map((i) => ({ label: i.label, pct: itemPct(i, after), delta: itemPct(i, after) })),
    ...d.removed.map((i) => ({ label: i.label, pct: 0, delta: -itemPct(i, before) })),
  ].map((c) => ({ ...c, pct: Math.round(c.pct * 10) / 10, delta: Math.round(c.delta * 10) / 10 }));
}
