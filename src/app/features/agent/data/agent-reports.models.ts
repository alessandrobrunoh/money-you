import type { ChartSegment, WaterfallStep } from '../../../shared/charts';
import { formatAgo, formatDay, formatEuro, formatWhen } from '../../../shared/format';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTextTone, MuTone } from '../../../shared/ui/tone/tone';
import type {
  ArticleDto,
  BodyTone,
  BriefingBodyDto,
  CategoryRoleDto,
  MemoryEntryDto,
  MorningBodyDto,
  PredictionDto,
  ReportDetailDto,
  ReportKindDto,
  ReportSummaryDto,
  WeeklyBodyDto,
} from './agent-reports.dto';

/** View models of the agent's report and content screens (7.5–7.9) and their mapping from the API. */

const IT_MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

function tone(t: BodyTone | undefined, fallback: MuTone = 'secondary'): MuTone {
  return t ?? fallback;
}

function cycle<T>(items: readonly T[], i: number): T {
  return items[i % items.length];
}

/** `YYYY-MM-DD` → `{ day, month }` without timezone shifts. */
function ymd(date: string): { y: number; m: number; d: number } {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return { y, m: m - 1, d };
}

/** Report period like the mockups: `5 dic`, `1–7 dic`, `30 nov – 6 dic`; the year only when it isn't this one. */
export function formatPeriod(start: string | null, end: string | null): string {
  const s = start ?? end;
  if (!s) return '';
  const e = end ?? s;
  const a = ymd(s);
  const b = ymd(e);
  if (a.y === b.y && a.m === b.m && a.d === b.d) return formatDay(s.slice(0, 10));
  if (a.y === b.y && a.m === b.m) return `${a.d}–${formatDay(e.slice(0, 10))}`;
  return `${formatDay(s.slice(0, 10), { year: a.y === b.y ? 'never' : 'auto' })} – ${formatDay(e.slice(0, 10))}`;
}

// ---------------------------------------------------------------- 7.5 morning

export interface ReportNews {
  readonly title: string;
  readonly meta: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  /** Pill text; empty = no pill. */
  readonly impact: string;
  readonly impactTone: MuTone;
  /** The article (opens in a new tab); empty when the agent has no link, then the row opens the news list. */
  readonly url: string;
}

/** Extra headline figure written by the agent (value already formatted). */
export interface ReportKpi {
  readonly label: string;
  readonly value: string;
}

export interface ReportAction {
  readonly text: string;
  readonly icon: string;
  readonly tone: MuTone;
  /** Optional inline action (label + route). */
  readonly action?: { readonly label: string; readonly link: string };
}

export interface MorningReport {
  readonly id: string;
  readonly kind: ReportKindDto;
  readonly read: boolean;
  readonly meta: string;
  readonly title: string;
  readonly yesterday: number | null;
  readonly week: number | null;
  readonly adherence: number | null;
  /** Agent-written figures other than the ones above (e.g. "Patrimonio"). */
  readonly kpis: readonly ReportKpi[];
  /** One sentence per entry. */
  readonly summary: readonly string[];
  readonly news: readonly ReportNews[];
  readonly actions: readonly ReportAction[];
}

const NEWS_SHAPES: readonly ShapeName[] = ['cookie', 'square', 'circle'];

const filled = (s: string | undefined | null): s is string => !!s && s.trim().length > 0;

/** `summary` is a string array; tolerate the older single string (split nothing, just wrap it). */
function summaryLines(s: MorningBodyDto['summary']): string[] {
  const lines = Array.isArray(s) ? s : s ? [s] : [];
  return lines.map((l) => l.trim()).filter(filled);
}

/** Morning report; special reports (title + summary) use the same layout. */
export function toMorningReport(r: ReportDetailDto<MorningBodyDto>): MorningReport {
  const b = r.body ?? {};
  const adherence = b.adherence ?? null;
  return {
    id: r.id,
    kind: r.kind,
    read: r.read,
    meta: b.meta ?? `Scritto dall'agente · ${formatWhen(r.createdAt)}`,
    title: r.title || b.title || '',
    yesterday: b.yesterdayPct ?? null,
    week: b.weekPct ?? null,
    adherence,
    // The adherence ring already shows "Aderenza": don't repeat it as a tile.
    kpis: (b.kpis ?? []).filter(
      (k) => filled(k.label) && filled(k.value) && !(adherence !== null && /aderenza/i.test(k.label)),
    ),
    summary: summaryLines(b.summary),
    news: (b.news ?? [])
      .filter((n) => filled(n.title))
      .map((n, i) => ({
        title: n.title,
        meta: n.meta ?? n.publisher ?? '',
        icon: n.icon ?? 'article',
        shape: cycle(NEWS_SHAPES, i),
        tone: tone(n.tone),
        impact: n.impact?.trim() ?? '',
        impactTone: tone(n.impactTone ?? n.tone),
        url: n.url ?? '',
      })),
    actions: (b.actions ?? [])
      .filter((a) => filled(a.text))
      .map((a) => ({
        text: a.text,
        icon: a.icon ?? 'check',
        tone: tone(a.tone),
        action: a.action && filled(a.action.label) && filled(a.action.link) ? a.action : undefined,
      })),
  };
}

// ---------------------------------------------------------------- 7.6 weekly

export interface ReportPrediction {
  readonly title: string;
  readonly outcome: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
}

export interface ScenarioRow {
  readonly label: string;
  readonly value: string;
  readonly delta: string;
  readonly deltaTone: MuTextTone;
}

export type EcbScenario = 'none' | 'cut25' | 'cut50';

export interface ScenarioOutcome {
  readonly rows: readonly ScenarioRow[];
  readonly verdict: string;
}

export interface NextWeekEvent {
  readonly day: string;
  readonly dayTone: 'tertiary' | 'primary';
  readonly title: string;
  readonly detail: string;
  readonly link: string;
}

export interface WeeklyReport {
  readonly id: string;
  readonly read: boolean;
  readonly number: number;
  readonly overline: string;
  readonly title: string;
  readonly subtitle: string;
  readonly predictions: readonly ReportPrediction[];
  readonly growth: readonly WaterfallStep[];
  readonly growthLabel: string;
  readonly scenarioTitle: string;
  readonly scenarios: Partial<Record<EcbScenario, ScenarioOutcome>>;
  readonly nextWeek: readonly NextWeekEvent[];
}

const PREDICTION_SHAPES: readonly ShapeName[] = ['cookie', 'flower', 'gem'];

function predictionIcon(outcome: string, t: MuTone): string {
  if (t === 'success') return 'check';
  if (t === 'error') return 'close';
  return /^in attesa/i.test(outcome) ? 'schedule' : 'pause';
}

function deltaTone(delta: string): MuTextTone {
  if (/^[−-]/.test(delta)) return 'error';
  if (delta.startsWith('+')) return 'success';
  return 'variant';
}

const compact = (v: number) => formatEuro(v, { compact: true, symbol: 'none' });

export function toWeeklyReport(r: ReportDetailDto<WeeklyBodyDto>): WeeklyReport {
  const b = r.body ?? {};
  const growth: WaterfallStep[] = (b.growth ?? []).map((g) => ({
    label: g.label,
    value: g.value,
    total: g.total,
    ...(g.total && g.value !== undefined ? { valueLabel: compact(g.value) } : {}),
    ...(g.label === 'Versato' ? { color: 'var(--mu-primary)' } : {}),
  }));
  const totals = growth.filter((g) => g.total && g.value !== undefined);
  const scenarios: Partial<Record<EcbScenario, ScenarioOutcome>> = {};
  for (const [key, s] of Object.entries(b.scenarios ?? {})) {
    scenarios[key as EcbScenario] = {
      rows: s.rows.map(([label, value, delta]) => ({ label, value, delta, deltaTone: deltaTone(delta) })),
      verdict: s.verdict,
    };
  }
  return {
    id: r.id,
    read: r.read,
    number: b.number ?? r.number,
    overline: b.overline ?? formatPeriod(r.periodStart, r.periodEnd),
    title: b.title ?? r.title,
    subtitle: b.subtitle ?? '',
    predictions: (b.predictions ?? []).map((p, i) => {
      const t = tone(p.tone);
      return { title: p.title, outcome: p.outcome, icon: predictionIcon(p.outcome, t), shape: cycle(PREDICTION_SHAPES, i), tone: t };
    }),
    growth,
    growthLabel:
      totals.length >= 2
        ? `Da dove arriva la crescita: da ${compact(totals[0].value!)} a ${compact(totals[totals.length - 1].value!)}`
        : 'Da dove arriva la crescita',
    scenarioTitle: b.scenarioTitle ?? '',
    scenarios,
    nextWeek: (b.nextWeek ?? []).map((e, i) => ({
      day: e.day,
      dayTone: i % 2 === 0 ? 'tertiary' : 'primary',
      title: e.title,
      detail: e.detail ?? '',
      link: e.link ?? '/agent',
    })),
  };
}

// ---------------------------------------------------------------- 7.7 archive

/** Kind of an archived agent report. Briefings are listed under the "Speciali" chip. */
export type ReportKind = ReportKindDto;
export type ReportFilter = 'all' | 'weekly' | 'morning' | 'special';

export interface ArchivedReport {
  readonly id: string;
  readonly kind: ReportKind;
  /** Kind of report, as words ("Settimanale"): the accessible name of the leading icon. */
  readonly badge: string;
  readonly icon: string;
  readonly title: string;
  /** Kind and period: "Settimanale n° 48 · 30 nov – 6 dic". */
  readonly period: string;
  readonly shape: ShapeName;
  readonly read: boolean;
}

export const REPORT_FILTERS: readonly { value: ReportFilter; label: string }[] = [
  { value: 'all', label: 'Tutti' },
  { value: 'weekly', label: 'Settimanali' },
  { value: 'morning', label: 'Mattino' },
  { value: 'special', label: 'Speciali' },
];

export function matchesFilter(kind: ReportKind, f: ReportFilter): boolean {
  if (f === 'all') return true;
  if (f === 'special') return kind === 'special' || kind === 'briefing';
  return kind === f;
}

/** Route that opens a report; the report id goes in `?id=`. Special reports reuse the morning layout. */
export const REPORT_ROUTES: Record<ReportKind, string> = {
  weekly: '/agent/reports/weekly',
  morning: '/agent/reports/morning',
  special: '/agent/reports/morning',
  briefing: '/agent/briefing',
};

/** Leading shape tone per report kind. */
export const REPORT_TONES: Record<ReportKind, { tone: MuTone; filled: boolean }> = {
  weekly: { tone: 'primary', filled: true },
  morning: { tone: 'warning', filled: false },
  special: { tone: 'tertiary', filled: false },
  briefing: { tone: 'tertiary', filled: false },
};

/** Leading icon and readable kind per report (A13: "MAT", "BRI" badges read as nothing). */
export const REPORT_LOOK: Record<ReportKind, { icon: string; label: string }> = {
  weekly: { icon: 'date_range', label: 'Settimanale' },
  morning: { icon: 'wb_sunny', label: 'Del mattino' },
  special: { icon: 'stars', label: 'Speciale' },
  briefing: { icon: 'event_note', label: 'Briefing del mese' },
};
const ARCHIVE_SHAPES: readonly ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf'];

export function toArchivedReport(r: ReportSummaryDto, i: number): ArchivedReport {
  const kind = r.kind === 'weekly' ? `${REPORT_LOOK.weekly.label} n° ${r.number}` : REPORT_LOOK[r.kind].label;
  const period = formatPeriod(r.periodStart, r.periodEnd);
  return {
    id: r.id,
    kind: r.kind,
    badge: REPORT_LOOK[r.kind].label,
    icon: REPORT_LOOK[r.kind].icon,
    title: r.title,
    period: period ? `${kind} · ${period}` : kind,
    shape: cycle(ARCHIVE_SHAPES, i),
    read: r.read,
  };
}

/** Prediction accuracy hero: totals plus the cumulative hit rate at the end of each of the last 12 months. */
export interface PredictionAccuracy {
  readonly hits: number;
  readonly total: number;
  readonly pct: number | null;
  readonly history: readonly number[];
  readonly labels: readonly string[];
  readonly trend: 'in crescita' | 'in calo' | 'stabile';
}

export function toAccuracy(items: readonly PredictionDto[], now = new Date()): PredictionAccuracy {
  const checked = items
    .filter((p) => p.outcome !== 'pending')
    .map((p) => ({ right: p.outcome === 'right', at: p.checkedAt ?? p.checkBy }))
    .sort((a, b) => a.at.localeCompare(b.at));
  const hits = checked.filter((c) => c.right).length;
  const history: number[] = [];
  const months: number[] = [];
  for (let back = 11; back >= 0; back--) {
    const end = new Date(now.getFullYear(), now.getMonth() - back + 1, 1).toISOString();
    const upTo = checked.filter((c) => c.at < end);
    if (!upTo.length) continue;
    history.push(Math.round((upTo.filter((c) => c.right).length / upTo.length) * 100));
    months.push((now.getMonth() - back + 12) % 12);
  }
  const labels = months.length
    ? [months[0], months[Math.floor((months.length - 1) / 2)], months[months.length - 1]].map((m) => IT_MONTHS[m])
    : [];
  const first = history[0] ?? 0;
  const last = history[history.length - 1] ?? 0;
  return {
    hits,
    total: checked.length,
    pct: checked.length ? Math.round((hits / checked.length) * 100) : null,
    history,
    labels: [...new Set(labels)],
    trend: last > first ? 'in crescita' : last < first ? 'in calo' : 'stabile',
  };
}

/** Something the agent has learned about the user ("Cosa ha imparato"). */
export interface Learning {
  readonly id: string;
  readonly text: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
}

const LEARNING_SHAPES: readonly ShapeName[] = ['leaf', 'gem', 'clover'];

/** The three most recent preferences and patterns from the agent's memory. */
export function toLearnings(entries: readonly MemoryEntryDto[]): Learning[] {
  return entries
    .filter((e) => e.kind === 'preference' || e.kind === 'pattern')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 3)
    .map((e, i) => ({
      id: e.id,
      text: e.text,
      icon: e.kind === 'preference' ? 'tune' : 'insights',
      shape: cycle(LEARNING_SHAPES, i),
      tone: e.kind === 'preference' ? 'secondary' : 'tertiary',
    }));
}

// ---------------------------------------------------------------- 7.8 briefing

export interface BriefingKpi {
  readonly id: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly value: string;
  readonly label: string;
}

/** Visual shown under an actionable briefing card's text. */
export type BriefingVisual =
  | { kind: 'target'; value: number; max: number; target: number; color: string; label: string }
  | { kind: 'wavy'; value: number; label: string }
  | { kind: 'split'; segments: ChartSegment[]; label: string };

/** Actionable briefing card. */
export interface BriefingAction {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly icon: string;
  readonly shape: ShapeName;
  /** Tone of the leading shape. */
  readonly tone: MuTone;
  /** Icon colour override (MacBook uses primary on a secondary shape). */
  readonly iconColor?: string;
  readonly radius: number;
  readonly visual: BriefingVisual;
  readonly cta: string;
  /** Primary CTA look: filled (first card) or tertiary container. */
  readonly ctaVariant: 'filled' | 'tertiary';
  /** Text shown once the user applies the suggestion. */
  readonly appliedText: string;
  /** Kind of the `/agent/suggestions` row this card applies, `info` or undefined for a local-only card. */
  readonly suggestionKind?: string;
}

export interface Briefing {
  readonly id: string;
  readonly runId: string | null;
  readonly read: boolean;
  readonly month: string;
  readonly kpis: readonly BriefingKpi[];
  readonly actions: readonly BriefingAction[];
}

const KPI_SHAPES: readonly ShapeName[] = ['cookie', 'flower', 'burst'];

/** Look of a card per visual kind (mockup 7.8: crypto target, MacBook wavy progress, cash split). */
const VISUAL_LOOK: Record<BriefingVisual['kind'], { icon: string; shape: ShapeName; tone: MuTone; iconColor?: string }> = {
  target: { icon: 'warning', shape: 'gem', tone: 'warning' },
  wavy: { icon: 'flag', shape: 'leaf', tone: 'secondary', iconColor: 'var(--mu-primary)' },
  split: { icon: 'savings', shape: 'flower', tone: 'success' },
};
const ACTION_ICONS: Record<string, string> = { crypto: 'currency_bitcoin', macbook: 'laptop_mac', cash: 'savings' };

export function toBriefing(r: ReportDetailDto<BriefingBodyDto>): Briefing {
  const b = r.body ?? {};
  return {
    id: r.id,
    runId: r.runId,
    read: r.read,
    month: b.month ?? '',
    kpis: (b.kpis ?? []).map((k, i) => ({ id: k.id, icon: k.icon, shape: cycle(KPI_SHAPES, i), value: k.value, label: k.label })),
    actions: (b.actions ?? []).map((a, i) => {
      const look = VISUAL_LOOK[a.visual.kind];
      const v = a.visual;
      let visual: BriefingVisual;
      switch (v.kind) {
        case 'target':
          visual = { ...v, color: 'var(--mu-warning)', label: a.title };
          break;
        case 'wavy':
          visual = { ...v, label: `${a.title}: ${Math.round(v.value)}%` };
          break;
        case 'split':
          visual = {
            kind: 'split',
            label: v.segments.map((s) => s.label).join(' e '),
            segments: v.segments.map((s, j) => ({
              value: s.value,
              label: s.label,
              color: j === 0 ? 'var(--mu-success)' : 'var(--mu-warning)',
            })),
          };
          break;
      }
      return {
        id: a.id,
        title: a.title,
        body: a.body,
        icon: ACTION_ICONS[a.id] ?? look.icon,
        shape: look.shape,
        tone: look.tone,
        iconColor: look.iconColor,
        radius: i === 0 ? 36 : 24,
        visual,
        cta: a.cta,
        ctaVariant: i === 0 ? 'filled' : 'tertiary',
        appliedText: a.appliedText,
        suggestionKind: a.suggestionKind,
      };
    }),
  };
}

// ---------------------------------------------------------------- 7.9 news

export type NewsImpact = 'high' | 'medium' | 'low';

/** Asset class used by the 7.9 chips. */
export type NewsAsset = 'crypto' | 'etf' | 'cash' | 'stock';

export interface NewsItem {
  readonly id: string;
  readonly impact: NewsImpact;
  readonly source: string;
  readonly ago: string;
  readonly title: string;
  readonly why: string;
  readonly assetLabel: string;
  readonly assetIcon: string;
  readonly asset: NewsAsset;
  /** In-app route of the asset chip. */
  readonly assetLink: string;
  readonly url: string;
}

export type NewsFilter = 'all' | 'high' | NewsAsset;

export const NEWS_FILTERS: readonly { value: NewsFilter; label: string }[] = [
  { value: 'all', label: 'Tutte' },
  { value: 'high', label: 'Alto impatto' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'etf', label: 'ETF' },
];

/** Badge text per impact. */
export const IMPACT_LABELS: Record<NewsImpact, string> = { high: 'ALTO', medium: 'MEDIO', low: 'BASSO' };

/** What the app knows about an instrument touched by an article: the holding name and category, or its catalog kind. */
export interface InstrumentInfo {
  readonly label?: string;
  /** Category slug, only for the in-app link (`/home/allocation/{key}`). */
  readonly categoryKey?: string;
  /** What the category holds; it decides the asset chip, whatever the category is called. */
  readonly categoryRole?: CategoryRoleDto;
  readonly kind?: string;
  /** The user's position in this instrument, when there is exactly one: the chip opens its detail (`/positions/{id}`). */
  readonly positionId?: string;
}

function assetOf(info: InstrumentInfo): NewsAsset {
  switch (info.categoryRole) {
    case 'crypto':
      return 'crypto';
    case 'cash':
      return 'cash';
    case 'trading':
      return 'stock';
    case 'equity':
    case 'thematic':
    case 'bond':
    case 'commodity':
      return info.kind === 'stock' ? 'stock' : 'etf';
  }
  switch (info.kind) {
    case 'crypto':
      return 'crypto';
    case 'cash':
      return 'cash';
    case 'stock':
      return 'stock';
    default:
      return 'etf';
  }
}

const ASSET_ICONS: Record<NewsAsset, string> = {
  crypto: 'toll',
  etf: 'monitoring',
  cash: 'account_balance',
  stock: 'candlestick_chart',
};

export function toNewsItem(a: ArticleDto, info: (instrumentId: string) => InstrumentInfo, now = Date.now()): NewsItem {
  const main = a.impacts[0];
  const i = main ? info(main.instrumentId) : {};
  const asset = assetOf(i);
  const ticker = main?.ticker ?? '';
  return {
    id: a.id,
    impact: a.level,
    source: a.publisher,
    ago: formatAgo(a.publishedAt, now),
    title: a.title,
    why: a.why || a.summary,
    assetLabel: i.label ?? main?.instrumentName ?? '',
    assetIcon: ticker === 'BTC' ? 'currency_bitcoin' : ASSET_ICONS[asset],
    asset,
    assetLink: i.positionId
      ? `/positions/${i.positionId}`
      : i.categoryKey
          ? `/home/allocation/${i.categoryKey}`
          : '/positions',
    url: a.url,
  };
}
