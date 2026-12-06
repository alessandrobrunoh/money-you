import { MenuItem } from '../../../shared/ui/menu/menu';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** "Piano di dicembre" card on Home (2.1). */
export interface HomePlanSummary {
  month: string;
  doneItems: number;
  totalItems: number;
  paid: number;
  amount: number;
  dueDay: number;
}

export const HOME_PLAN: HomePlanSummary = {
  month: 'dicembre',
  doneItems: 6,
  totalItems: 12,
  paid: 890,
  amount: 1000,
  dueDay: 31,
};

export type PlanAction = 'open' | 'done' | 'edit' | 'skip';

export const HOME_PLAN_ACTIONS: MenuItem<PlanAction>[] = [
  { value: 'done', label: 'Segna voci come fatte', icon: 'task_alt' },
  { value: 'edit', label: 'Modifica il piano', icon: 'edit' },
  { value: 'skip', label: 'Salta questo mese', icon: 'event_busy' },
];

/** Morning report teaser card. */
export const HOME_MORNING_REPORT = {
  title: 'Report del mattino pronto',
  subtitle: '2 notizie rilevanti · prossimo giro 18:30',
  link: '/agent/reports/morning',
};

/** Agent suggestion shown under the out-of-target rows. */
export const HOME_AGENT_SUGGESTION = "Crypto sopra il target: l'agente propone una pausa sugli acquisti.";

export interface QuickLink {
  label: string;
  icon: string;
  shape: ShapeName;
  link: string;
}

export const HOME_QUICK_LINKS: QuickLink[] = [
  { label: 'Statistiche', icon: 'monitoring', shape: 'square', link: '/stats' },
  { label: 'Rischio', icon: 'shield', shape: 'gem', link: '/risk' },
  { label: 'Mercati', icon: 'public', shape: 'circle', link: '/markets' },
  { label: 'Tasse', icon: 'receipt_long', shape: 'cookie4', link: '/taxes' },
];

/** Accounts shown in the "I tuoi conti" row, in order, with their avatar shape and target screen. */
export interface HomeAccountCard {
  accountId: string;
  shape: ShapeName;
  link: string;
}

export const HOME_ACCOUNT_CARDS: HomeAccountCard[] = [
  { accountId: 'personale', shape: 'cookie', link: '/accounts/switch' },
  { accountId: 'cointestato', shape: 'square', link: '/accounts/switch' },
  { accountId: 'ethan', shape: 'flower', link: '/accounts/child/ethan' },
];
