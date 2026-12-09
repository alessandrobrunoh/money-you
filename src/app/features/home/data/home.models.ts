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

export type PlanAction = 'open' | 'edit' | 'skip' | 'rebalance' | 'plans';

/** Where each plan action goes; every entry says exactly what it opens. */
export const PLAN_ACTION_LINK: Record<PlanAction, string> = {
  open: '/plans/monthly',
  edit: '/plans',
  // the monthly plan opens its "Salta il resto del mese" confirmation: nothing is skipped from Home itself
  skip: '/plans/monthly?skip=1',
  rebalance: '/plans/rebalance',
  plans: '/plans',
};

export const HOME_PLAN_ACTIONS: MenuItem<PlanAction>[] = [
  { value: 'edit', label: 'Modifica il piano', icon: 'edit' },
  { value: 'skip', label: 'Salta questo mese', icon: 'event_busy' },
  { value: 'rebalance', label: 'Ribilancia', icon: 'balance' },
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

/** Two rows of three: money in and out first, then the insights. */
export const HOME_QUICK_LINKS: QuickLink[] = [
  { label: 'Budget', icon: 'account_balance_wallet', shape: 'cookie', link: '/budget' },
  { label: 'Spese', icon: 'shopping_cart', shape: 'circle', link: '/budget/expenses' },
  { label: 'Costi fissi', icon: 'event_repeat', shape: 'flower', link: '/budget/recurring' },
  { label: 'Tasse', icon: 'receipt_long', shape: 'cookie4', link: '/taxes' },
  { label: 'Statistiche', icon: 'monitoring', shape: 'square', link: '/stats' },
  { label: 'Rischio', icon: 'shield', shape: 'gem', link: '/risk' },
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
