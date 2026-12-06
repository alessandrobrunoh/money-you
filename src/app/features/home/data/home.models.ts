import { MenuItem } from '../../../shared/ui/menu/menu';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** "Piano di dicembre" card on Home (2.1), from the current monthly run. */
export interface HomePlanSummary {
  /** Month name, lower case ("dicembre"). */
  month: string;
  doneItems: number;
  totalItems: number;
  /** Amount already done this month (EUR). */
  paid: number;
  /** Planned amount of the month (EUR, skipped items excluded). */
  amount: number;
  /** Server-side progress, 0–100. */
  pct: number;
  /** Last day of the month ("scade il 31"). */
  dueDay: number;
  daysLeft: number;
}

export type PlanAction = 'open' | 'done' | 'edit' | 'skip';

export const HOME_PLAN_ACTIONS: MenuItem<PlanAction>[] = [
  { value: 'done', label: 'Segna voci come fatte', icon: 'task_alt' },
  { value: 'edit', label: 'Modifica il piano', icon: 'edit' },
  { value: 'skip', label: 'Salta questo mese', icon: 'event_busy' },
];

/** Morning report teaser card. */
export interface HomeMorningReport {
  title: string;
  subtitle: string;
  link: string;
}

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

/** Avatar shape per account kind in the "I tuoi conti" row. */
export const ACCOUNT_CARD_SHAPE: Record<string, ShapeName> = {
  personal: 'cookie',
  joint: 'square',
  child: 'flower',
  sandbox: 'circle',
};
