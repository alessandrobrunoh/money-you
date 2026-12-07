import type { BarListItem, FunnelStep, HeatmapCell } from '../../../shared/charts';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTone } from '../../../shared/ui/tone/tone';

/** View models of the agent core screens (7.1–7.4, 7.10–7.12), built from the API by `agent-api.ts`. */

// ---------- 7.1 Agente ----------

export interface AgentStatus {
  readonly overline: string;
  readonly title: string;
  readonly icon: string;
}

export interface AgentMetric {
  readonly icon: string;
  readonly label: string;
  readonly value: string;
}

export interface AgentTodayRun {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly time: string;
  /** `skipped`: the scheduler did not run it; `detail` says why. */
  readonly status: 'done' | 'later' | 'failed' | 'skipped';
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  /** Router link of the row. */
  readonly link: string;
}

export interface AgentAutomation {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly enabled: boolean;
  /** Owner or household admin: may switch it on/off, edit or delete it. */
  readonly canManage: boolean;
}

// ---------- 7.2 Chat ----------

export interface ChatAllocationRow {
  readonly name: string;
  readonly platform: string;
  readonly amount: number;
  /** Colour of the 8×28 marker (token). */
  readonly color: string;
}

/** Rich answer: split of an amount across positions, with plan adherence. */
export interface ChatAllocationAnswer {
  readonly kind: 'allocation';
  readonly intro: string;
  readonly rows: readonly ChatAllocationRow[];
  readonly score: string;
  readonly scoreNote: string;
  readonly context: string;
}

/** Rich answer: impact of a scenario on the portfolio. `amount` is null when the person can't see balances. */
export interface ChatImpactAnswer {
  readonly kind: 'impact';
  readonly amount: number | null;
  readonly share: string;
  readonly text: string;
}

/** Plain text answer. */
export interface ChatTextAnswer {
  readonly kind: 'text';
  readonly text: string;
}

export type ChatAnswer = ChatAllocationAnswer | ChatImpactAnswer | ChatTextAnswer;

export type ChatMessage =
  | { readonly id: string; readonly from: 'user'; readonly text: string }
  | { readonly id: string; readonly from: 'agent'; readonly answer: ChatAnswer };

// ---------- 7.3 Attività ----------

export type ActivityRange = 'day' | 'week' | 'month';

export interface ActivityPeriod {
  readonly wakes: number;
  readonly articles: number;
  readonly notifications: number;
  /** Heatmap: rows = time of day, columns depend on the period. */
  readonly columns: readonly string[];
  readonly cells: readonly (readonly (HeatmapCell | null)[])[];
  readonly funnel: readonly FunnelStep[];
  readonly runs: readonly BarListItem[];
}

// ---------- 7.4 Esecuzione ----------

export interface RunStep {
  readonly title: string;
  readonly detail: string;
  readonly duration: string;
  readonly icon: string;
  readonly shape: ShapeName;
  /** Highlighted (filled primary) step, e.g. the final reschedule. */
  readonly highlight?: boolean;
}

export interface RunSource {
  readonly initial: string;
  readonly shape: ShapeName;
  readonly title: string;
  readonly meta: string;
  /** The article itself; empty when the agent didn't keep a link. */
  readonly url: string;
}

export interface AgentRun {
  readonly id: string;
  /** Local start time: "oggi 13:17", "ieri 07:00", "mar 8 dic, 07:00". */
  readonly time: string;
  /** Still going: no duration yet, the page refreshes until it ends. */
  readonly running: boolean;
  readonly trigger: string;
  readonly triggerIcon: string;
  /** "Automazione “…” · durata 38 s". */
  readonly note: string;
  readonly steps: readonly RunStep[];
  readonly conclusion: string;
  readonly sources: readonly RunSource[];
  readonly cost: string;
  readonly suggestionIds: readonly string[];
}

// ---------- 7.10 Sveglie ----------

/** Who scheduled a wake-up (7.10 badge). */
export type AlarmSource = 'agent' | 'rule';

/** One day of the 7.10 strip. */
export interface AlarmDay {
  /** Index from today (0 = today). */
  offset: number;
  /** Short weekday ("VEN"). */
  dow: string;
  /** Capitalised short weekday for list rows ("Ven"). */
  dowShort: string;
  /** Full weekday for the list header ("Venerdì"). */
  dowLong: string;
  date: number;
}

/** A scheduled agent wake-up (7.10). */
export interface Alarm {
  id: string;
  /** Day offset from today. */
  day: number;
  time: string;
  title: string;
  detail: string;
  source: AlarmSource;
  /** The API row, for editing. */
  label: string;
  scheduledAt: string;
  automationId: string | null;
  kind: string;
}

// ---------- 7.11 Nuova automazione ----------

/** Section of a parsed automation rule (7.11). */
export type RuleStep = 'when' | 'do' | 'notify';

/** One block of the parsed rule (QUANDO / FA / AVVISA). */
export interface RuleBlock {
  step: RuleStep;
  label: string;
  title: string;
  detail: string;
  icon: string;
  shape: ShapeName;
}

// ---------- 7.12 Memoria ----------

/** A remembered preference, pattern or fact (7.12). */
export interface MemoryEntry {
  id: string;
  kind: 'preference' | 'pattern' | 'fact';
  scope: 'personal' | 'household';
  text: string;
  /** Where it comes from ("Da un tuo feedback · report 41"). */
  source: string;
  shape: ShapeName;
  deletable: boolean;
}

/** Confidence of an open prediction. */
export type Confidence = 'alta' | 'media' | 'bassa';

/** A prediction the agent will verify later (7.12). */
export interface OpenPrediction {
  id: string;
  text: string;
  verifyOn: string;
  confidence: Confidence;
  /** 0–100, drives the wavy bar. */
  score: number;
}
