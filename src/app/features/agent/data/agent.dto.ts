/**
 * JSON shapes of `/agent/…` used by the agent core screens (7.1–7.4, 7.10–7.12). They mirror the DTO structs in
 * `backend/crates/api/src/routes/agent/` (camelCase, amounts in EUR as numbers, instants as ISO strings).
 */

export type AgentStatusDto = 'active' | 'paused' | 'quiet';
export type WakeKindDto = 'scheduled' | 'market' | 'autonomous' | 'manual';
export type WakeStatusDto = 'pending' | 'running' | 'done' | 'skipped' | 'cancelled';

/** `GET /agent/hub`. */
export interface HubDto {
  status: AgentStatusDto;
  pausedUntil: string | null;
  autonomy: string;
  nextWake: { id: string; label: string; kind: WakeKindDto; scheduledAt: string } | null;
  lastRun: {
    id: string;
    triggerLabel: string;
    status: string;
    startedAt: string;
    conclusion: string | null;
    costEur: number;
  } | null;
  wakesToday: number;
  maxWakesPerDay: number;
  unreadReports: number;
  openSuggestions: number;
  budget: { spentEur: number; limitEur: number; pct: number; calls: number };
  automations: { id: string; name: string; enabled: boolean }[];
  model: string;
}

/** `GET|PUT /agent/settings`, `POST /agent/pause|resume`. */
export interface SettingsDto {
  monthlyBudgetEur: number;
  maxWakesPerDay: number;
  /** `HH:MM`; quiet hours are off when `quietFrom === quietTo`. */
  quietFrom: string;
  quietTo: string;
  autonomy: string;
  paused: boolean;
  pausedUntil: string | null;
  updatedAt: string;
}

export interface UpdateSettingsDto {
  monthlyBudgetEur?: number;
  maxWakesPerDay?: number;
  quietFrom?: string;
  quietTo?: string;
  autonomy?: string;
  pausedUntil?: string | null;
}

/** `GET /agent/automations` row. `trigger`/`action`/`notify` are the QUANDO / FA / AVVISA blocks. */
export interface AutomationDto {
  id: string;
  accountId: string | null;
  ownerPersonId: string;
  name: string;
  prompt: string;
  trigger: Record<string, unknown> & { type?: string; label?: string };
  action: Record<string, unknown> & { type?: string; kind?: string };
  notify: Record<string, unknown>;
  /** Italian labels of the three blocks; `null` when the stored rule is not in a known shape. */
  summary: AutomationSummaryDto | null;
  enabled: boolean;
  lastRunAt: string | null;
  createdAt: string;
}

export interface AutomationSummaryDto {
  when: string;
  do: string;
  notify: string;
  notifyDetail: string;
}

/**
 * `POST /agent/automations/parse { text, accountId? }`: a draft validated like a saved automation, ready for
 * `POST /agent/automations`. Nothing is saved. A sentence the agent cannot turn into a rule is a 422 on `text`.
 */
export interface AutomationDraftDto {
  name: string;
  /** The account the rule is tied to (the one sent, else the household's default account). */
  accountId: string | null;
  /** The sentence, kept as the automation's prompt. */
  prompt: string;
  trigger: AutomationDto['trigger'];
  action: AutomationDto['action'];
  notify: AutomationDto['notify'];
  summary: AutomationSummaryDto | null;
  costEur: number;
}

export interface CreateAutomationDto {
  accountId?: string | null;
  name: string;
  prompt?: string;
  trigger: unknown;
  action: unknown;
  notify?: unknown;
  enabled?: boolean;
}

/** `GET /agent/wakes?from&to`. */
export interface WakeDto {
  id: string;
  automationId: string | null;
  kind: WakeKindDto;
  label: string;
  scheduledAt: string;
  status: WakeStatusDto;
  /** Why the scheduler did not run a `skipped` wake; see `SKIP_REASON_LABEL`. */
  skipReason: WakeSkipReasonDto | null;
  createdAt: string;
}

export type WakeSkipReasonDto =
  | 'paused'
  | 'quiet_hours'
  | 'daily_limit'
  | 'budget'
  | 'missed'
  | 'automation_disabled'
  | 'invalid_rule'
  | 'no_person'
  | 'no_access'
  | 'stale'
  | 'error';

export interface CreateWakeDto {
  label: string;
  /** RFC 3339 with the client's offset: quiet hours and "per day" are judged in that offset. */
  scheduledAt: string;
  kind?: 'manual' | 'scheduled';
  automationId?: string;
}

/** `PATCH /agent/wakes/{id}`: at least one field. */
export interface UpdateWakeDto {
  label?: string;
  /** RFC 3339 with the client's offset, like {@link CreateWakeDto.scheduledAt}. */
  scheduledAt?: string;
}

/** `GET /agent/runs` row. */
export interface RunSummaryDto {
  id: string;
  wakeId: string | null;
  onBehalfOf: string | null;
  triggerLabel: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  costEur: number;
  conclusion: string | null;
}

/** `GET /agent/runs/{id}`, `POST /agent/runs`, `POST /agent/automations/{id}/run`. */
export interface RunDetailDto extends RunSummaryDto {
  durationMs: number | null;
  model: string;
  steps: { position: number; title: string; detail: string | null; durationMs: number }[];
  sources: { title: string; url: string | null; publisher: string | null }[];
  reportIds: string[];
  suggestionIds: string[];
}

/** `GET /agent/suggestions`. Applying one records the decision; nothing is executed (D2/D9). */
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

/** `POST /agent/suggestions/{id}/apply`. */
export interface ApplySuggestionDto {
  suggestion: SuggestionDto;
  nextStep: { title: string; description: string; link: string };
}

/** `GET /agent/threads`. */
export interface ThreadDto {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

/** `GET /agent/threads/{id}/messages`. `rich` is `{ kind: text | allocation | impact, … }` on agent messages. */
export interface MessageDto {
  id: string;
  role: 'user' | 'agent';
  content: string;
  rich: RichAnswerDto | null;
  createdAt: string;
}

export type RichAnswerDto =
  | { kind: 'text'; text: string }
  | {
      kind: 'allocation';
      intro: string;
      rows: { name: string; key?: string; platform?: string; amount: number }[];
      score: string;
      scoreNote?: string;
      context?: string;
    }
  | { kind: 'impact'; amount: number | null; share: string; text: string };

/** `POST /agent/threads/{id}/messages`. */
export interface ExchangeDto {
  thread: ThreadDto;
  message: MessageDto;
  reply: MessageDto;
  costEur: number;
}

/** `GET /agent/memory`. */
export interface MemoryDto {
  id: string;
  kind: 'preference' | 'pattern' | 'fact';
  text: string;
  scope: 'personal' | 'household';
  /** Where it comes from; `user` when someone typed it in. */
  source: string;
  confidence: number;
  deletable: boolean;
  createdAt: string;
}

export interface CreateMemoryDto {
  kind: MemoryDto['kind'];
  text: string;
  scope?: MemoryDto['scope'];
}

/** `PATCH /agent/memory/{id}`: at least one field; scope, source and author never change. */
export interface UpdateMemoryDto {
  kind?: MemoryDto['kind'];
  text?: string;
}

/** `GET /agent/predictions`. */
export interface PredictionsDto {
  items: {
    id: string;
    reportId: string | null;
    statement: string;
    /** 0–1. */
    confidence: number;
    /** `YYYY-MM-DD`. */
    checkBy: string;
    outcome: 'pending' | 'right' | 'wrong';
    checkedAt: string | null;
  }[];
  accuracy: { right: number; wrong: number; pending: number; pct: number | null };
}

/** `GET /agent/news` (only the fields 7.3 counts). */
export interface ArticleDto {
  id: string;
  title: string;
  publisher: string;
  publishedAt: string;
  level: 'high' | 'medium' | 'low';
}

/** `GET /notifications` (only the fields 7.3 counts). */
export interface NotificationDto {
  id: string;
  title: string;
  link: string | null;
  createdAt: string;
}

/** `GET /instruments?q=` (only what the automation parser needs). */
export interface InstrumentHitDto {
  id: string;
  name: string;
  ticker: string | null;
}
