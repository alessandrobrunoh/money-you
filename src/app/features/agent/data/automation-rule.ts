import { ApiError, errorMessage } from '../../../core/api/api-error';
import { formatNumber, formatPrice } from '../../../shared/format';
import type { RuleBlock, RuleStep } from './agent.models';

/**
 * Automation rules (7.11): the QUANDO / FA / AVVISA JSON accepted by `POST /agent/automations` (see
 * `backend/crates/api/src/routes/agent/rules.rs`), their Italian blocks, and a small keyword parser.
 *
 * Sentences are turned into rules by `POST /agent/automations/parse`. The keyword parser below is only the offline
 * fallback, used when that request cannot reach the server; its output is always a rule the server validates.
 */

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type TriggerSpec =
  | { type: 'schedule'; time: string; days?: Weekday[] }
  | { type: 'price'; instrumentId: string; condition: 'move' | 'above' | 'below'; value: number; windowHours?: number }
  | { type: 'weight_drift'; thresholdPts: number; categoryKey?: string }
  | { type: 'news'; minImpact: 'medium' | 'high'; instrumentIds?: string[] };

export type ActionSpec =
  | { type: 'report'; kind: 'morning' | 'weekly' | 'special' | 'briefing'; maxLines?: number }
  | { type: 'suggest_rebalance' }
  | { type: 'notify'; maxLines?: number };

export interface NotifySpec {
  channel: 'push' | 'email' | 'report_only';
  maxLines?: number;
  quietHoursFallback: 'morning_report' | 'drop';
}

export interface RuleSpec {
  trigger: TriggerSpec;
  action: ActionSpec;
  notify: NotifySpec;
}

/** Instrument names known to the screen (for the QUANDO block of price rules). */
export type InstrumentNames = Readonly<Record<string, string>>;

/** Finds an instrument for a word of the text (catalog search); `null` when nothing matches. */
export type InstrumentLookup = (word: string) => Promise<{ id: string; name: string } | null>;

/** The rule the screen opens with (the example prompt of the mockup). */
export const DEFAULT_RULE: RuleSpec = {
  trigger: { type: 'news', minImpact: 'medium' },
  action: { type: 'notify', maxLines: 3 },
  notify: { channel: 'push', maxLines: 3, quietHoursFallback: 'morning_report' },
};

/** Rules that need an account (the server refuses them household-wide). */
export function needsAccount(rule: RuleSpec): boolean {
  return rule.trigger.type === 'weight_drift' || rule.action.type === 'suggest_rebalance';
}

// ---------- blocks ----------

const DAY_LABEL: Record<Weekday, string> = {
  mon: 'lun',
  tue: 'mar',
  wed: 'mer',
  thu: 'gio',
  fri: 'ven',
  sat: 'sab',
  sun: 'dom',
};

const REPORT_LABEL: Record<Extract<ActionSpec, { type: 'report' }>['kind'], string> = {
  morning: 'report del mattino',
  weekly: 'report settimanale',
  special: 'report speciale',
  briefing: 'briefing mensile',
};

const num = (v: number) => formatNumber(v, { decimals: 'auto' });

function whenBlock(t: TriggerSpec, names: InstrumentNames): Pick<RuleBlock, 'title' | 'detail'> {
  switch (t.type) {
    case 'schedule':
      return {
        title: t.days?.length ? `${t.days.map((d) => DAY_LABEL[d]).join(', ')} alle ${t.time}` : `Ogni giorno alle ${t.time}`,
        detail: 'Esecuzione programmata',
      };
    case 'price': {
      const name = names[t.instrumentId] ?? 'Lo strumento';
      if (t.condition === 'move') {
        return { title: `${name} si muove oltre il ${num(t.value)}%`, detail: `in ${t.windowHours ?? 24} ore` };
      }
      return {
        title: `${name} va ${t.condition === 'above' ? 'sopra' : 'sotto'} ${formatPrice(t.value)}`,
        detail: 'Controlla il prezzo',
      };
    }
    case 'weight_drift':
      return {
        title: `${t.categoryKey ?? 'Una categoria'} si scosta di ${num(t.thresholdPts)} pt`,
        detail: 'rispetto ai target del piano',
      };
    case 'news': {
      const ids = t.instrumentIds ?? [];
      return {
        title: t.minImpact === 'high' ? 'Notizia di impatto alto' : 'Notizia di impatto medio o alto',
        detail: ids.length ? `su ${ids.map((id) => names[id] ?? 'uno strumento').join(', ')}` : 'sugli strumenti che hai',
      };
    }
  }
}

function doBlock(a: ActionSpec): Pick<RuleBlock, 'title' | 'detail'> {
  switch (a.type) {
    case 'report':
      return {
        title: `Scrive il ${REPORT_LABEL[a.kind]}`,
        detail: a.maxLines ? `Max ${a.maxLines} righe · sola lettura` : 'Sola lettura',
      };
    case 'suggest_rebalance':
      return { title: 'Prepara una proposta di ribilanciamento', detail: 'Da approvare · non muove denaro' };
    case 'notify':
      return { title: "Cerca, legge le fonti, stima l'impatto", detail: 'Sola lettura' };
  }
}

function notifyBlock(n: NotifySpec): Pick<RuleBlock, 'title' | 'detail'> {
  const lines = n.maxLines ? ` di ${n.maxLines} righe` : '';
  const title = n.channel === 'email' ? `Email${lines}` : n.channel === 'report_only' ? 'Solo nel report' : `Push${lines}`;
  return {
    title,
    detail: n.quietHoursFallback === 'drop' ? 'Di notte non avvisa' : 'Di notte va nel report del mattino',
  };
}

export function toBlocks(rule: RuleSpec, names: InstrumentNames = {}): RuleBlock[] {
  return [
    { step: 'when', label: 'QUANDO', icon: 'bolt', shape: 'cookie', ...whenBlock(rule.trigger, names) },
    { step: 'do', label: 'FA', icon: 'manage_search', shape: 'flower', ...doBlock(rule.action) },
    { step: 'notify', label: 'AVVISA', icon: 'notifications', shape: 'gem', ...notifyBlock(rule.notify) },
  ];
}

// ---------- API ----------

/**
 * The rule of a saved automation or of a `POST /agent/automations/parse` draft (both are `{ trigger, action, notify }`
 * as the server normalised them); `null` when the stored rule is not in a known shape.
 */
export function ruleFromApi(r: { trigger: unknown; action: unknown; notify?: unknown }): RuleSpec | null {
  const trigger = r.trigger as TriggerSpec | undefined;
  const action = r.action as ActionSpec | undefined;
  if (!trigger?.type || !action?.type) return null;
  const notify = (r.notify as Partial<NotifySpec> | undefined) ?? {};
  return {
    trigger,
    action,
    notify: {
      channel: notify.channel ?? 'push',
      maxLines: notify.maxLines,
      quietHoursFallback: notify.quietHoursFallback ?? 'morning_report',
    },
  };
}

/** Instruments the QUANDO block names (to look their names up). */
export function ruleInstrumentIds(rule: RuleSpec): string[] {
  const t = rule.trigger;
  if (t.type === 'price') return [t.instrumentId];
  if (t.type === 'news') return t.instrumentIds ?? [];
  return [];
}

/** The parse request never reached the server: the offline fallback may take over. */
export function isOffline(err: unknown): boolean {
  return ApiError.from(err).code === 'network';
}

/**
 * Message for a failed parse or save. The parse endpoint's 422 carries its Italian explanation as a plain string
 * under `details.text` ("non ho capito la regola: …"), which the generic field-error reader does not pick up.
 */
export function parseProblem(err: unknown): string {
  const e = ApiError.from(err);
  if (e.code === 'validation_failed' && e.details && typeof e.details === 'object') {
    const text = (e.details as Record<string, unknown>)['text'];
    const first = Array.isArray(text) ? text[0] : undefined;
    if (typeof first === 'string' && first) return first.charAt(0).toLocaleUpperCase('it') + first.slice(1);
  }
  // The offline parser throws plain errors with an Italian message.
  if (e.code === 'unknown') return e.message;
  return errorMessage(err);
}

// ---------- local keyword parser (offline fallback) ----------

const WEEKDAYS: [RegExp, Weekday][] = [
  [/luned[iì]/, 'mon'],
  [/marted[iì]/, 'tue'],
  [/mercoled[iì]/, 'wed'],
  [/gioved[iì]/, 'thu'],
  [/venerd[iì]/, 'fri'],
  [/sabat/, 'sat'],
  [/domenic/, 'sun'],
];

const STOPWORDS = new Set(
  (
    'alle allo agli dalla dalle della delle dello degli nella nelle negli sulla sulle sugli una uno che chi con per ' +
    'tra fra non più meno molto poco oltre sotto sopra scende sale salgono scendono crolla cala perde guadagna ' +
    'muove varia variazione avvisami avvisa dimmi scrivimi mandami manda notifica notizia notizie importante ' +
    'prezzo valore euro ore ora giorno giorni settimana mese ogni mattina sera quando appena dopo prima almeno ' +
    'righe riga email mail push report leggi leggila legge cerca controlla questo questa quello quella mio mia ' +
    'miei mie tuo tua suo sua cosa come anche solo sempre vale costa scendesse salisse dovesse'
  ).split(' '),
);

function lines(t: string): number | undefined {
  const m = /(\d+)\s*righ/.exec(t);
  return m ? Math.min(10, Math.max(1, Number(m[1]))) : undefined;
}

function decimal(s: string): number {
  return Number(s.replace(/\./g, '').replace(',', '.'));
}

export function parseAction(text: string): ActionSpec {
  const t = text.toLowerCase();
  if (/ribilanc|propon|proposta/.test(t)) return { type: 'suggest_rebalance' };
  if (/report|riassunto|briefing|riepilogo/.test(t)) {
    const kind = /settiman/.test(t) ? 'weekly' : /mese|mensile|briefing/.test(t) ? 'briefing' : 'morning';
    const max = lines(t);
    return max ? { type: 'report', kind, maxLines: max } : { type: 'report', kind };
  }
  const max = lines(t);
  return max ? { type: 'notify', maxLines: max } : { type: 'notify' };
}

export function parseNotify(text: string): NotifySpec {
  const t = text.toLowerCase();
  const channel = /e-?mail/.test(t) ? 'email' : /solo nel report|nel report|non avvisarmi/.test(t) ? 'report_only' : 'push';
  const quietHoursFallback = /di notte non|non disturb|mai di notte/.test(t) ? 'drop' : 'morning_report';
  const max = lines(t);
  return max ? { channel, maxLines: max, quietHoursFallback } : { channel, quietHoursFallback };
}

/** QUANDO from words. Price rules look the instrument up in the catalog; throws an Italian message when stuck. */
export async function parseTrigger(text: string, lookup: InstrumentLookup): Promise<{ trigger: TriggerSpec; names: Record<string, string> }> {
  const t = text.toLowerCase();
  const pct = /(\d+(?:[.,]\d+)?)\s*(%|per\s?cento)/.exec(t);
  const euros = /(\d[\d.]*(?:,\d+)?)\s*(€|euro)/.exec(t) ?? /€\s*(\d[\d.]*(?:,\d+)?)/.exec(t);
  const priceWords = /scend|sal[ei]|crol|cal[ai]|sopra|sotto|muov|perd|guadagn|varia|supera/.test(t);

  if (/notizi|news|articol/.test(t)) {
    return { trigger: { type: 'news', minImpact: /alt[oa]|molto importante|grave|forte/.test(t) ? 'high' : 'medium' }, names: {} };
  }

  if ((pct || euros) && priceWords) {
    const instrument = await findInstrument(text, lookup);
    if (!instrument) throw new Error('Non ho capito lo strumento: scrivi il nome, per esempio «Bitcoin».');
    const names = { [instrument.id]: instrument.name };
    if (euros && /sotto|scende sotto|sotto i/.test(t)) {
      return { trigger: { type: 'price', instrumentId: instrument.id, condition: 'below', value: decimal(euros[1]) }, names };
    }
    if (euros && /sopra|supera|oltre/.test(t)) {
      return { trigger: { type: 'price', instrumentId: instrument.id, condition: 'above', value: decimal(euros[1]) }, names };
    }
    const hours = /in\s+(\d+)\s*or[ae]/.exec(t);
    const windowHours = hours ? Math.min(168, Math.max(1, Number(hours[1]))) : /settiman/.test(t) ? 168 : 24;
    return {
      trigger: { type: 'price', instrumentId: instrument.id, condition: 'move', value: pct ? decimal(pct[1]) : 5, windowHours },
      names,
    };
  }

  if (/target|scost|sbilanc|ribilanc/.test(t)) {
    const pts = /(\d+(?:[.,]\d+)?)\s*(punti|pt|%)/.exec(t);
    const categoryKey = /crypto|cripto|bitcoin/.test(t) ? 'crypto' : undefined;
    const trigger: TriggerSpec = { type: 'weight_drift', thresholdPts: pts ? decimal(pts[1]) : 5 };
    if (categoryKey) trigger.categoryKey = categoryKey;
    return { trigger, names: {} };
  }

  const clock = /(\d{1,2})[:.](\d{2})/.exec(t) ?? /alle\s+(\d{1,2})\b/.exec(t);
  const days = WEEKDAYS.filter(([re]) => re.test(t)).map(([, d]) => d);
  if (/weekend|fine settimana/.test(t)) days.push('sat', 'sun');
  if (/feriali|lavorativ/.test(t)) days.push('mon', 'tue', 'wed', 'thu', 'fri');
  if (clock || days.length || /ogni|tutti i giorni|mattina|sera/.test(t)) {
    let time = /sera/.test(t) ? '19:00' : '07:00';
    if (clock) {
      const h = Math.min(23, Number(clock[1]));
      const m = clock[2] ? Math.min(59, Number(clock[2])) : 0;
      time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    if (!days.length && /ogni settimana|settimanal/.test(t)) days.push('mon');
    const trigger: TriggerSpec = { type: 'schedule', time };
    if (days.length) trigger.days = [...new Set(days)];
    return { trigger, names: {} };
  }

  return { trigger: { type: 'news', minImpact: 'medium' }, names: {} };
}

/** The first word of the text that the catalog knows (name or ticker). */
async function findInstrument(text: string, lookup: InstrumentLookup): Promise<{ id: string; name: string } | null> {
  const words = [...new Set(text.match(/[\p{L}][\p{L}\d&-]{2,}/gu) ?? [])].filter(
    (w) => !STOPWORDS.has(w.toLowerCase()),
  );
  for (const word of words.slice(0, 5)) {
    const hit = await lookup(word);
    if (hit) return hit;
  }
  return null;
}

/** The whole rule from a description. */
export async function parseRuleText(
  text: string,
  lookup: InstrumentLookup,
): Promise<{ rule: RuleSpec; names: Record<string, string> }> {
  const { trigger, names } = await parseTrigger(text, lookup);
  return { rule: { trigger, action: parseAction(text), notify: parseNotify(text) }, names };
}

/** One block re-read from the words typed in the edit sheet. */
export async function parseRuleStep(
  step: RuleStep,
  text: string,
  rule: RuleSpec,
  lookup: InstrumentLookup,
): Promise<{ rule: RuleSpec; names: Record<string, string> }> {
  if (step === 'when') {
    const { trigger, names } = await parseTrigger(text, lookup);
    return { rule: { ...rule, trigger }, names };
  }
  if (step === 'do') return { rule: { ...rule, action: parseAction(text) }, names: {} };
  return { rule: { ...rule, notify: parseNotify(text) }, names: {} };
}
