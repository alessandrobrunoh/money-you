import type { BarListItem, FunnelStep, HeatmapCell } from '../../../shared/charts';
import { formatDay, formatEuro, formatNumber, formatWhen } from '../../../shared/format';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTextTone, MuTone } from '../../../shared/ui/tone/tone';
import type {
  ArticleDto,
  AutomationDto,
  HubDto,
  MemoryDto,
  MessageDto,
  NotificationDto,
  PredictionsDto,
  RunDetailDto,
  RunSummaryDto,
  WakeDto,
  WakeKindDto,
  WakeSkipReasonDto,
} from './agent.dto';
import type {
  ActivityPeriod,
  ActivityRange,
  AgentAutomation,
  AgentRun,
  AgentStatus,
  AgentTodayRun,
  Alarm,
  AlarmDay,
  ChatAnswer,
  ChatMessage,
  Confidence,
  MemoryEntry,
  OpenPrediction,
  RunStep,
} from './agent.models';
import {
  addDays,
  clock,
  dayMonth,
  dayOffset,
  runDuration,
  startOfDay,
  stepDuration,
  weekdayLong,
  weekdayShort,
  weekdayShortCap,
} from './agent-time';

/** DTO → view-model mapping for the agent core screens. Pure functions, no I/O. */

const SHAPES: readonly ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf', 'flower', 'pill'];

function shapeAt(i: number, shapes: readonly ShapeName[] = SHAPES): ShapeName {
  return shapes[((i % shapes.length) + shapes.length) % shapes.length];
}

/** "Ricontrolla Bitcoin · se scende sotto 88.000 €" → ["Ricontrolla Bitcoin", "Se scende sotto 88.000 €"]. */
export function splitLabel(label: string): [string, string] {
  const i = label.indexOf(' · ');
  if (i < 0) return [label, ''];
  const rest = label.slice(i + 3).trim();
  return [label.slice(0, i).trim(), rest.charAt(0).toLocaleUpperCase('it') + rest.slice(1)];
}

export const WAKE_KIND_LABEL: Record<WakeKindDto, string> = {
  scheduled: 'Pianificata',
  market: 'Trigger di mercato',
  autonomous: 'Si è programmato da solo',
  manual: 'Avviata a mano',
};

/** Why the scheduler skipped a wake (`WakeDto.skipReason`), as shown under the wake. */
export const SKIP_REASON_LABEL: Record<WakeSkipReasonDto, string> = {
  paused: 'Agente sospeso',
  quiet_hours: 'Ore di silenzio',
  daily_limit: 'Limite di esecuzioni raggiunto',
  budget: 'Budget AI esaurito',
  missed: 'Troppo in ritardo',
  automation_disabled: 'Automazione disattivata',
  invalid_rule: 'Regola non valida',
  no_person: 'Nessuno a cui riferirla',
  no_access: 'Conto non più accessibile',
  stale: 'Interrotta',
  error: 'Errore',
};

/** Label of the model that ran a run: the mock engine by name, otherwise the configured provider's model id. */
export function modelLabel(model: string): string {
  return model === 'mock' ? 'mock deterministico' : `provider AI esterno · ${model}`;
}

const WAKE_KIND_TONE: Record<WakeKindDto, MuTone> = {
  scheduled: 'success',
  market: 'warning',
  autonomous: 'primary',
  manual: 'secondary',
};

const WAKE_KIND_ICON: Record<WakeKindDto, string> = {
  scheduled: 'schedule',
  market: 'bolt',
  autonomous: 'stars',
  manual: 'play_arrow',
};

// ---------- automations ----------

/** Icon of an automation from its QUANDO / FA blocks (canonical rules and older stored shapes). */
export function automationIcon(a: Pick<AutomationDto, 'trigger' | 'action'>): string {
  const t = a.trigger?.type;
  const act = a.action?.type;
  const kind = a.action?.kind;
  if (kind === 'morning') return 'wb_sunny';
  if (kind === 'weekly' || kind === 'briefing') return 'event';
  if (t === 'news' || act === 'news_scan') return 'newspaper';
  if (t === 'price' || t === 'price_move') return 'bolt';
  if (t === 'stale_data' || act === 'remind') return 'update';
  if (act === 'research') return 'travel_explore';
  if (t === 'weight_drift' || act === 'suggest_rebalance') return 'balance';
  if (t === 'schedule') return 'schedule';
  return 'smart_toy';
}

/** Short label for the "Esecuzioni per automazione" bars (fits the 80px label column). */
export function automationShortLabel(a: AutomationDto): string {
  const t = a.trigger?.type;
  const act = a.action?.type;
  const kind = a.action?.kind;
  if (kind === 'morning') return 'Mattino';
  if (kind === 'weekly') return 'Settimana';
  if (kind === 'briefing') return 'Briefing';
  if (t === 'news' || act === 'news_scan') return 'Notizie';
  if (t === 'price' || t === 'price_move') return 'Volatilità';
  if (t === 'stale_data' || act === 'remind') return 'Promemoria';
  if (act === 'research') return 'Ricerca';
  if (t === 'weight_drift' || act === 'suggest_rebalance') return 'Ribilancio';
  return a.name;
}

/** One-line description: the server's QUANDO label, or the label stored with older rules. */
export function automationDetail(a: AutomationDto): string {
  if (a.summary?.when) return a.summary.when;
  return typeof a.trigger?.label === 'string' ? a.trigger.label : '';
}

export function toAutomations(rows: readonly AutomationDto[], personId: string | null, isAdmin: boolean): AgentAutomation[] {
  const shapes: ShapeName[] = ['circle', 'gem', 'leaf', 'flower', 'pill'];
  return rows.map((a, i) => ({
    id: a.id,
    title: a.name,
    detail: automationDetail(a),
    icon: automationIcon(a),
    shape: shapeAt(i, shapes),
    enabled: a.enabled,
    canManage: isAdmin || a.ownerPersonId === personId,
  }));
}

// ---------- 7.1 home ----------

const FOREVER_YEAR = 9000;

export function toAgentStatus(hub: HubDto | null): AgentStatus {
  if (!hub) return { overline: '', title: '', icon: 'bedtime' };
  if (hub.status === 'paused') {
    const until = hub.pausedUntil ? new Date(hub.pausedUntil) : null;
    const overline =
      !until || until.getFullYear() >= FOREVER_YEAR
        ? 'Sospeso · finché non lo riattivi'
        : `Sospeso fino a ${formatWhen(until)}`;
    return { overline, title: 'Non lavora e non legge notizie finché è sospeso', icon: 'pause_circle' };
  }
  // "In pausa" read as "switched off" (A9): between runs the agent is simply waiting for the next one.
  const prefix = hub.status === 'quiet' ? 'Ore di silenzio' : 'In attesa';
  if (!hub.nextWake) return { overline: prefix, title: 'Nessuna esecuzione in programma', icon: 'bedtime' };
  return {
    overline: `${prefix} · prossimo giro ${formatWhen(hub.nextWake.scheduledAt)}`,
    title: splitLabel(hub.nextWake.label)[0],
    icon: hub.status === 'quiet' ? 'bedtime' : 'schedule',
  };
}

export const RUN_STATUS: Record<AgentTodayRun['status'], { label: string; tone: MuTextTone }> = {
  done: { label: 'Fatto', tone: 'success' },
  later: { label: 'Dopo', tone: 'variant' },
  failed: { label: 'Errore', tone: 'error' },
  skipped: { label: 'Saltata', tone: 'variant' },
};

/**
 * Today's wakes (done, running, pending, and skipped with the reason) plus the first one of the coming days, each
 * linked to its run, report or the alarms screen.
 */
export function toTodayRuns(
  wakes: readonly WakeDto[],
  runs: readonly RunSummaryDto[],
  automations: readonly AutomationDto[],
): AgentTodayRun[] {
  const live = wakes
    .filter((w) => w.status !== 'cancelled')
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const today = live.filter((w) => dayOffset(new Date(w.scheduledAt)) === 0);
  const next = live.find((w) => dayOffset(new Date(w.scheduledAt)) > 0 && w.status === 'pending');
  const rows = next ? [...today, next] : today;
  const byWake = new Map(runs.filter((r) => r.wakeId).map((r) => [r.wakeId!, r]));
  const autos = new Map(automations.map((a) => [a.id, a]));

  return rows.map((w, i) => {
    const run = byWake.get(w.id);
    const automation = w.automationId ? autos.get(w.automationId) : undefined;
    const at = new Date(w.scheduledAt);
    const [title] = splitLabel(w.label);
    const skipped = !run && w.status === 'skipped';
    const later = !run && !skipped && w.status !== 'done';
    const failed = run?.status === 'failed';
    const icon = skipped
      ? 'event_busy'
      : automation
        ? automationIcon(automation)
        : later
          ? 'schedule'
          : WAKE_KIND_ICON[w.kind];
    let detail: string;
    if (skipped) {
      detail = w.skipReason ? SKIP_REASON_LABEL[w.skipReason] : 'Non eseguita';
    } else if (run) {
      detail = failed ? 'Non riuscita' : `${WAKE_KIND_LABEL[w.kind]} · ${runDuration(durationOf(run))}`;
    } else if (w.status === 'running') {
      detail = 'In corso';
    } else if (w.kind === 'autonomous') {
      detail = WAKE_KIND_LABEL.autonomous;
    } else {
      detail = w.status === 'done' ? WAKE_KIND_LABEL[w.kind] : 'In attesa';
    }
    const reportKind = automation?.action?.type === 'report' ? automation.action.kind : undefined;
    let link = '/agent/alarms';
    if (run) {
      link =
        !failed && (reportKind === 'morning' || reportKind === 'weekly')
          ? `/agent/reports/${reportKind}`
          : `/agent/runs/${run.id}`;
    }
    return {
      id: w.id,
      title,
      detail,
      time: dayOffset(at) === 0 ? clock(at) : formatWhen(at),
      status: failed ? 'failed' : skipped ? 'skipped' : later ? 'later' : 'done',
      icon,
      shape: shapeAt(i),
      tone: later || skipped ? 'neutral' : failed ? 'error' : WAKE_KIND_TONE[w.kind],
      link,
    };
  });
}

function durationOf(r: RunSummaryDto): number | null {
  return r.finishedAt ? new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime() : null;
}

export function budgetText(spent: number, limit: number): string {
  return `${formatEuro(spent, { decimals: 2 })} di ${formatEuro(limit, { decimals: 'auto' })}`;
}

// ---------- 7.2 chat ----------

const ALLOCATION_COLORS = [
  'var(--mu-primary)',
  'var(--mu-primary-light)',
  'var(--mu-inverse-surface)',
  'var(--mu-outline-variant)',
];

export function toChatMessage(m: MessageDto): ChatMessage {
  if (m.role === 'user') return { id: m.id, from: 'user', text: m.content };
  return { id: m.id, from: 'agent', answer: toChatAnswer(m) };
}

function toChatAnswer(m: MessageDto): ChatAnswer {
  const rich = m.rich;
  if (rich?.kind === 'allocation') {
    return {
      kind: 'allocation',
      intro: rich.intro,
      rows: (rich.rows ?? []).map((r, i) => ({
        name: r.name,
        platform: r.platform ?? '',
        amount: r.amount,
        color: ALLOCATION_COLORS[Math.min(i, ALLOCATION_COLORS.length - 1)],
      })),
      score: rich.score,
      scoreNote: rich.scoreNote ?? '',
      context: rich.context ?? '',
    };
  }
  if (rich?.kind === 'impact') {
    return { kind: 'impact', amount: rich.amount ?? null, share: rich.share, text: rich.text };
  }
  // A plain-text rich payload can be a one-line summary of a longer answer: show the full content.
  return { kind: 'text', text: m.content || (rich?.kind === 'text' ? rich.text : '') };
}

// ---------- 7.3 activity ----------

export const ACTIVITY_HOURS = ['06', '12', '18', '24'];

export const ACTIVITY_LEGEND = [
  { color: 'var(--mu-primary)', label: 'Pianificata' },
  { color: 'var(--mu-warning)', label: 'Mercato' },
  { color: 'var(--mu-tertiary)', label: 'Da solo' },
];

const CELL: Record<'P' | 'MK' | 'S', HeatmapCell> = {
  P: { color: 'var(--mu-primary)', label: 'pianificata' },
  MK: { color: 'var(--mu-warning)', label: 'mercato' },
  S: { color: 'var(--mu-tertiary)', shape: 'round', label: 'da solo' },
};

function cellKind(kind: WakeKindDto): keyof typeof CELL {
  return kind === 'market' ? 'MK' : kind === 'autonomous' ? 'S' : 'P';
}

const BAR_COLORS = [
  undefined,
  'var(--mu-primary-light)',
  'var(--mu-tertiary)',
  'var(--mu-warning)',
  'var(--mu-secondary)',
];

/** Start of the period for 7.3: today, this week (from Monday) or this month. */
export function activityStart(range: ActivityRange, now = new Date()): Date {
  const today = startOfDay(now);
  if (range === 'day') return today;
  if (range === 'week') return addDays(today, -((today.getDay() + 6) % 7));
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

export function toActivity(
  range: ActivityRange,
  wakes: readonly WakeDto[],
  automations: readonly AutomationDto[],
  articles: readonly ArticleDto[],
  notifications: readonly NotificationDto[],
  now = new Date(),
): ActivityPeriod {
  const from = activityStart(range, now).getTime();
  const inPeriod = (iso: string) => {
    const t = new Date(iso).getTime();
    return t >= from && t <= now.getTime();
  };
  const done = wakes.filter((w) => (w.status === 'done' || w.status === 'running') && inPeriod(w.scheduledAt));
  const kept = articles.filter((a) => inPeriod(a.publishedAt));
  const relevant = kept.filter((a) => a.level === 'high' || a.level === 'medium');
  const sent = notifications.filter((n) => n.link?.startsWith('/agent') && inPeriod(n.createdAt));

  // Heatmap: rows are 6-hour slots; columns are quarters of the hour (day), weekdays (week) or weeks (month).
  let columns: string[];
  let column: (d: Date) => number;
  if (range === 'day') {
    columns = [':00', ':15', ':30', ':45'];
    column = (d) => Math.floor(d.getMinutes() / 15);
  } else if (range === 'week') {
    columns = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];
    column = (d) => (d.getDay() + 6) % 7;
  } else {
    columns = ['S1', 'S2', 'S3', 'S4'];
    column = (d) => Math.min(3, Math.floor((d.getDate() - 1) / 7));
  }
  const counts: Map<string, number>[][] = ACTIVITY_HOURS.map(() => columns.map(() => new Map()));
  for (const w of done) {
    const d = new Date(w.scheduledAt);
    const row = Math.min(3, Math.floor(d.getHours() / 6));
    const bucket = counts[row][column(d)];
    const k = cellKind(w.kind);
    bucket.set(k, (bucket.get(k) ?? 0) + 1);
  }
  const cells = counts.map((row) =>
    row.map((bucket) => {
      let best: keyof typeof CELL | null = null;
      for (const [k, n] of bucket) if (!best || n > (bucket.get(best) ?? 0)) best = k as keyof typeof CELL;
      return best ? CELL[best] : null;
    }),
  );

  const n = (v: number) => formatNumber(v);
  const funnel: FunnelStep[] = [
    { value: kept.length, label: 'Sui tuoi asset', display: n(kept.length) },
    { value: relevant.length, label: 'Impatto ≥ medio', display: n(relevant.length) },
    { value: sent.length, display: n(sent.length) },
  ];

  const autos = new Map(automations.map((a) => [a.id, a]));
  const perLabel = new Map<string, number>();
  for (const w of done) {
    const a = w.automationId ? autos.get(w.automationId) : undefined;
    const label = a
      ? automationShortLabel(a)
      : w.kind === 'autonomous'
        ? 'Da solo'
        : w.kind === 'market'
          ? 'Mercato'
          : 'Manuale';
    perLabel.set(label, (perLabel.get(label) ?? 0) + 1);
  }
  const runs: BarListItem[] = [...perLabel.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, value], i) => ({ label, value, valueLabel: String(value), color: BAR_COLORS[i % BAR_COLORS.length] }));

  return {
    wakes: done.length,
    articles: kept.length,
    notifications: sent.length,
    columns,
    cells,
    funnel,
    runs,
  };
}

// ---------- 7.4 run ----------

function stepIcon(title: string): string {
  const t = title.toLowerCase();
  if (/prezz|quotaz/.test(t)) return 'monitoring';
  if (/cercat|cerca/.test(t)) return 'search';
  if (/fonti|lett|legg|notizi/.test(t)) return 'menu_book';
  if (/calcol|impatto|stim/.test(t)) return 'calculate';
  if (/decis/.test(t)) return 'gavel';
  if (/programm|svegli/.test(t)) return 'alarm';
  if (/report|scritt|riassun/.test(t)) return 'description';
  if (/propost|propon/.test(t)) return 'lightbulb';
  if (/portafogl|posizion|piano/.test(t)) return 'account_balance_wallet';
  return 'check_circle';
}

export function toAgentRun(
  run: RunDetailDto | null,
  wake: WakeDto | null,
  automation: AutomationDto | null,
): AgentRun | null {
  if (!run) return null;
  const steps: RunStep[] = run.steps.map((s, i) => {
    const icon = stepIcon(s.title);
    return {
      title: s.title,
      detail: s.detail ?? '',
      duration: stepDuration(s.durationMs),
      icon,
      shape: shapeAt(i),
      highlight: icon === 'alarm' && i === run.steps.length - 1,
    };
  });
  const origin = automation
    ? `Automazione “${automation.name}”`
    : wake
      ? WAKE_KIND_LABEL[wake.kind]
      : 'Esecuzione';
  const failed = run.status === 'failed';
  const running = run.status === 'running' || (run.durationMs === null && !run.finishedAt);
  // `durationMs` is null while the run is still going (WAVE1-BACKEND §2).
  const duration = running
    ? 'in corso'
    : run.durationMs === null
      ? 'durata non disponibile'
      : `durata ${runDuration(run.durationMs)}`;
  return {
    id: run.id,
    time: formatWhen(run.startedAt),
    running,
    trigger: run.triggerLabel,
    triggerIcon: failed ? 'error' : automation ? automationIcon(automation) : wake ? WAKE_KIND_ICON[wake.kind] : 'bolt',
    note: `${origin} · ${duration}`,
    steps,
    conclusion: run.conclusion ?? (run.status === 'running' ? 'Sta ancora lavorando…' : ''),
    sources: run.sources.map((s, i) => ({
      initial: (s.publisher || s.title).charAt(0).toLocaleUpperCase('it'),
      shape: shapeAt(i, ['cookie', 'square', 'circle']),
      title: s.title,
      meta: s.publisher ?? '',
      url: s.url ?? '',
    })),
    cost: `Costo: ${formatEuro(run.costEur, { decimals: 2 })} · ${modelLabel(run.model)}`,
    suggestionIds: run.suggestionIds,
  };
}

// ---------- 7.10 alarms ----------

export function alarmDays(now = new Date()): AlarmDay[] {
  return Array.from({ length: 7 }, (_, offset) => {
    const d = addDays(startOfDay(now), offset);
    return {
      offset,
      dow: weekdayShort(d).toLocaleUpperCase('it'),
      dowShort: weekdayShortCap(d),
      dowLong: weekdayLong(d),
      date: d.getDate(),
    };
  });
}

/** Upcoming wakes (pending or running) of the next 7 days. */
export function toAlarms(wakes: readonly WakeDto[]): Alarm[] {
  return wakes
    .filter((w) => w.status === 'pending' || w.status === 'running')
    .map((w) => {
      const at = new Date(w.scheduledAt);
      const [title, rest] = splitLabel(w.label);
      return {
        id: w.id,
        day: dayOffset(at),
        time: clock(at),
        title,
        detail: rest || WAKE_KIND_LABEL[w.kind],
        source: w.kind === 'autonomous' ? ('agent' as const) : ('rule' as const),
        label: w.label,
        scheduledAt: w.scheduledAt,
        automationId: w.automationId,
        kind: w.kind,
      };
    })
    .filter((a) => a.day >= 0 && a.day < 7)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

// ---------- 7.12 memory ----------

export function memorySource(m: MemoryDto): string {
  if (m.source === 'user') return `Aggiunta da te · ${formatDay(m.createdAt)}`;
  return m.source;
}

export function toMemoryEntries(rows: readonly MemoryDto[]): MemoryEntry[] {
  const shapes: ShapeName[] = ['gem', 'leaf', 'flower'];
  const index = { preference: 0, pattern: 0, fact: 0 };
  return rows.map((m) => ({
    id: m.id,
    kind: m.kind,
    scope: m.scope,
    text: m.text,
    source: memorySource(m),
    shape: shapeAt(index[m.kind]++, shapes),
    deletable: m.deletable,
  }));
}

function confidenceOf(c: number): Confidence {
  if (c >= 0.75) return 'alta';
  if (c >= 0.45) return 'media';
  return 'bassa';
}

export function toPredictions(dto: PredictionsDto | null): OpenPrediction[] {
  if (!dto) return [];
  return dto.items
    .filter((p) => p.outcome === 'pending')
    .sort((a, b) => a.checkBy.localeCompare(b.checkBy))
    .map((p) => {
      const [y, mo, d] = p.checkBy.split('-').map(Number);
      const date = new Date(y, mo - 1, d);
      const off = dayOffset(date);
      return {
        id: p.id,
        text: p.statement,
        verifyOn: formatDay(date, { weekday: off >= 0 && off < 7 }),
        confidence: confidenceOf(p.confidence),
        score: Math.round(p.confidence * 100),
      };
    });
}
