import { ShapeName } from '../../../shared/ui/shape/shape-paths';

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

export const AUTOMATION_PROMPT =
  'Se esce una notizia importante su un ETF che ho, leggila e dimmi in 3 righe se cambia qualcosa per il mio piano.';

export const AUTOMATION_PERMISSIONS =
  'Può leggere e scrivere note. Non può cambiare target o posizioni senza la tua approvazione.';

/** Rule the agent proposes for `AUTOMATION_PROMPT`. */
export const DEFAULT_RULE: readonly RuleBlock[] = [
  {
    step: 'when',
    label: 'QUANDO',
    title: 'Notizia di impatto medio o alto',
    detail: 'su FTSE All-World e sui 4 ETF tematici',
    icon: 'bolt',
    shape: 'cookie',
  },
  {
    step: 'do',
    label: 'FA',
    title: "Cerca, legge 3 fonti, stima l'impatto",
    detail: 'Max 2 volte al giorno · sola lettura',
    icon: 'manage_search',
    shape: 'flower',
  },
  {
    step: 'notify',
    label: 'AVVISA',
    title: 'Push di 3 righe',
    detail: 'Di notte va nel report del mattino',
    icon: 'notifications',
    shape: 'gem',
  },
];

/**
 * Tiny mock "parser": tweaks the default rule from a few keywords so that sending a new prompt
 * visibly changes the proposal.
 */
export function parseAutomation(text: string): RuleBlock[] {
  const t = text.toLowerCase();
  const [when, act, notify] = DEFAULT_RULE.map((b) => ({ ...b }));

  if (/bitcoin|btc|crypto/.test(t)) {
    when.title = /scend|sotto|cal/.test(t) ? 'Bitcoin scende oltre il 5% in un giorno' : 'Notizia di impatto medio o alto';
    when.detail = 'su Bitcoin ed Ethereum';
  } else if (/bce|tass/.test(t)) {
    when.title = 'Decisione o discorso della BCE';
    when.detail = 'tassi di interesse e conto deposito';
  } else if (/nvidia|azion/.test(t)) {
    when.title = 'Trimestrale o notizia di impatto alto';
    when.detail = 'su NVIDIA e sugli ETF che la contengono';
  }

  const lines = t.match(/(\d+)\s*righ/);
  if (lines) notify.title = `Push di ${lines[1]} righe`;
  if (/mail|email/.test(t)) notify.title = 'Email con il riepilogo';
  if (/report|settiman/.test(t) && !lines) notify.title = 'Solo nel report settimanale';

  if (/ogni ora|spesso/.test(t)) act.detail = 'Max 6 volte al giorno · sola lettura';

  return [when, act, notify];
}
