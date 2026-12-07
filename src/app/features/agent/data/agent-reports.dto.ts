/**
 * API shapes for the agent's reports and content screens (7.5–7.9, 7.13), from
 * `backend/crates/api/src/routes/agent/{reports,news,suggestions,memory}.rs` and `routes/catalog`.
 * Report bodies are free JSON written by the agent: every field is optional on the client.
 */

export type ReportKindDto = 'morning' | 'weekly' | 'special' | 'briefing';

/** `GET /agent/reports?kind=&limit=` row. */
export interface ReportSummaryDto {
  id: string;
  kind: ReportKindDto;
  number: number;
  title: string;
  accountId: string | null;
  runId: string | null;
  /** `YYYY-MM-DD`. */
  periodStart: string | null;
  periodEnd: string | null;
  read: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface PredictionDto {
  id: string;
  reportId: string | null;
  statement: string;
  confidence: number;
  checkBy: string;
  outcome: 'pending' | 'right' | 'wrong';
  checkedAt: string | null;
}

/** `GET /agent/reports/{id}`. */
export interface ReportDetailDto<B = unknown> extends ReportSummaryDto {
  body: B;
  predictions: PredictionDto[];
}

/** `GET /agent/predictions`. */
export interface PredictionsDto {
  items: PredictionDto[];
  accuracy: { right: number; wrong: number; pending: number; pct: number | null };
}

/** Tone names the agent writes in report bodies. */
export type BodyTone = 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'neutral';

/** Category `role` (`GET /accounts/{a}/categories`, `/portfolio` allocation rows, each holding's `category`). */
export type CategoryRoleDto =
  | 'cash'
  | 'equity'
  | 'bond'
  | 'thematic'
  | 'crypto'
  | 'trading'
  | 'commodity'
  | 'real_estate'
  | 'other';

// ---------------------------------------------------------------- report bodies

/** A headline the morning report links to (schema `AgentReportBody.news[]`). */
export interface ReportNewsDto {
  title: string;
  meta?: string;
  icon?: string;
  tone?: BodyTone;
  /** Pill text ("Impatto alto", "Da seguire"); its colour is `impactTone`. */
  impact?: string;
  impactTone?: BodyTone;
  publisher?: string;
  level?: ImpactLevelDto;
  direction?: 'positive' | 'negative' | 'neutral' | string;
  /** The article itself, when the agent has it. */
  url?: string;
}

/** One "Cosa fare" row (schema `AgentReportBody.actions[]`); `action` is an in-app link button. */
export interface ReportActionDto {
  text: string;
  icon?: string;
  tone?: BodyTone;
  action?: { label: string; link: string };
}

/** `AgentReportBody` of morning and special reports. */
export interface MorningBodyDto {
  meta?: string;
  /** One sentence per item, rendered as a list. Older bodies may still carry a single string. */
  summary?: string[] | string;
  yesterdayPct?: number;
  weekPct?: number;
  adherence?: number;
  /** Extra headline figures (`{ label, value }`, value already formatted by the agent). */
  kpis?: { label: string; value: string }[];
  news?: ReportNewsDto[];
  actions?: ReportActionDto[];
  /** Special reports reuse the morning layout: `title` + `summary`. */
  title?: string;
}

export interface WeeklyBodyDto {
  number?: number;
  overline?: string;
  title?: string;
  subtitle?: string;
  predictions?: { title: string; outcome: string; tone?: BodyTone }[];
  growth?: { label: string; value?: number; total?: boolean }[];
  marketTotal?: number;
  scenarioTitle?: string;
  /** Keyed `none` / `cut25` / `cut50`; rows are `[label, value, delta]`. */
  scenarios?: Record<string, { rows: [string, string, string][]; verdict: string }>;
  nextWeek?: { day: string; title: string; detail?: string; link?: string }[];
}

export type BriefingVisualDto =
  | { kind: 'target'; value: number; max: number; target: number }
  | { kind: 'wavy'; value: number }
  | { kind: 'split'; segments: { label: string; value: number }[] };

export interface BriefingBodyDto {
  month?: string;
  kpis?: { id: string; icon: string; label: string; value: string }[];
  actions?: {
    id: string;
    title: string;
    body: string;
    cta: string;
    appliedText: string;
    /** Kind of the matching `/agent/suggestions` row, or `info` when there is nothing to apply. */
    suggestionKind?: string;
    visual: BriefingVisualDto;
  }[];
}

// ---------------------------------------------------------------- suggestions, news, memory, catalog

export interface SuggestionDto {
  id: string;
  accountId: string | null;
  runId: string | null;
  kind: string;
  title: string;
  body: string;
  payload: unknown;
  status: 'open' | 'ignored' | 'applied' | 'expired';
  resolvedBy: string | null;
  resolvedAt: string | null;
  /** Until then the agent does not propose this kind again on this account (set by a snoozed "Ignora"). */
  ignoredUntil: string | null;
  createdAt: string;
}

/** `POST /agent/suggestions/{id}/ignore { snooze }`: `month` until the 1st of next month, or `forever`. */
export type SuggestionSnooze = 'month' | 'forever';

export interface ApplySuggestionDto {
  suggestion: SuggestionDto;
  nextStep: { title: string; description: string; link: string };
}

export type ImpactLevelDto = 'high' | 'medium' | 'low';

/** `GET /agent/news?impact=&limit=`. */
export interface ArticleDto {
  id: string;
  title: string;
  summary: string;
  url: string;
  publisher: string;
  publishedAt: string;
  level: ImpactLevelDto;
  why: string;
  impacts: {
    instrumentId: string;
    instrumentName: string;
    ticker: string;
    level: ImpactLevelDto;
    direction: string;
    accounts: string[];
  }[];
}

/** `GET /agent/memory`. */
export interface MemoryEntryDto {
  id: string;
  kind: 'fact' | 'pattern' | 'preference' | string;
  text: string;
  scope: string;
  source: string;
  confidence: number;
  deletable: boolean;
  createdAt: string;
}

/** `GET /instruments/{id}` and `GET /instruments?q=`. */
export interface InstrumentDto {
  id: string;
  name: string;
  isin: string | null;
  ticker: string;
  kind: 'etf' | 'etc' | 'stock' | 'crypto' | 'bond' | 'fund' | 'cash';
  currency: string;
  terPct: number | null;
  distribution: string | null;
  defaultCategory: string | null;
  taxRegime: string;
  quote: { price: number; changePctDay: number; asOf: string } | null;
}
