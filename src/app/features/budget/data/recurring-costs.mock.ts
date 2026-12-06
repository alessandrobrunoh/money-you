import { ShapeName } from '../../../shared/ui/shape/shape-paths';

export type CostFrequency = 'monthly' | 'yearly';
export type RecurringFilter = 'monthly' | 'yearly' | 'all';

export interface RecurringCost {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly amount: number;
  readonly frequency: CostFrequency;
  readonly shape: ShapeName;
  /** Optional detail route (loans). */
  readonly link?: string;
}

export interface RecurringGroup {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  /** Category colour (token). Icon background is this colour at 20%. */
  readonly color: string;
  /** Group total shown in the "Tutti" view, as in the mockup badge. */
  readonly summary: { readonly amount: number; readonly per: 'mese' | 'anno' };
  readonly items: readonly RecurringCost[];
}

/** Totals of the "Tutti" view (mockup values: include costs not itemised here, e.g. spese condominiali). */
export const RECURRING_TOTALS_ALL = { monthly: 1030, yearly: 13284 } as const;

export const RECURRING_GROUPS: readonly RecurringGroup[] = [
  {
    id: 'casa',
    title: 'Casa',
    icon: 'home',
    color: 'var(--mu-primary)',
    summary: { amount: 820, per: 'mese' },
    items: [
      { id: 'affitto', label: 'Affitto', detail: 'Ogni 1 del mese', amount: 650, frequency: 'monthly', shape: 'cookie' },
      { id: 'luce-gas', label: 'Luce e gas', detail: 'Mensile · media 12 mesi', amount: 95, frequency: 'monthly', shape: 'square' },
      { id: 'internet', label: 'Internet', detail: 'Mensile', amount: 25, frequency: 'monthly', shape: 'circle' },
      { id: 'assicurazione', label: 'Assicurazione casa', detail: 'Annuale · marzo', amount: 180, frequency: 'yearly', shape: 'gem' },
    ],
  },
  {
    id: 'prestiti',
    title: 'Prestiti',
    icon: 'directions_car',
    color: 'var(--mu-tertiary)',
    summary: { amount: 210, per: 'mese' },
    items: [
      {
        id: 'auto',
        label: 'Finanziamento auto',
        detail: '38 rate restanti su 60 · fino a gen 2030',
        amount: 210,
        frequency: 'monthly',
        shape: 'cookie',
        link: '/budget/loans/auto',
      },
    ],
  },
  {
    id: 'tasse',
    title: 'Tasse',
    icon: 'account_balance',
    color: 'var(--mu-amber)',
    summary: { amount: 3120, per: 'anno' },
    items: [
      { id: 'irpef', label: 'IRPEF saldo + acconti', detail: 'Giugno e novembre', amount: 1840, frequency: 'yearly', shape: 'cookie' },
      { id: 'imu-tari', label: 'IMU / TARI', detail: 'Giugno e dicembre', amount: 410, frequency: 'yearly', shape: 'square' },
      { id: 'bollo-auto', label: 'Bollo auto', detail: 'Annuale · aprile', amount: 230, frequency: 'yearly', shape: 'circle' },
      { id: 'bollo-titoli', label: 'Imposta di bollo titoli', detail: '0,20% annuo · stimata', amount: 340, frequency: 'yearly', shape: 'gem' },
      { id: 'plusvalenze', label: 'Imposta su plusvalenze', detail: '26% su realizzi · stimata', amount: 300, frequency: 'yearly', shape: 'leaf' },
    ],
  },
  {
    id: 'abbonamenti',
    title: 'Abbonamenti',
    icon: 'subscriptions',
    color: 'var(--mu-secondary)',
    summary: { amount: 43, per: 'mese' },
    items: [
      { id: 'streaming', label: 'Streaming', detail: 'Annuale · settembre', amount: 96, frequency: 'yearly', shape: 'cookie' },
      { id: 'palestra', label: 'Palestra', detail: 'Annuale · gennaio', amount: 420, frequency: 'yearly', shape: 'square' },
    ],
  },
];

/** "Dove vanno" colours, in group order (mockup: Casa, Prestiti, Tasse, Abbonamenti). */
export const RECURRING_MIX_COLORS: Readonly<Record<string, string>> = {
  casa: 'var(--mu-primary)',
  prestiti: 'var(--mu-tertiary)',
  tasse: 'var(--mu-amber)',
  abbonamenti: 'var(--mu-primary-light)',
};

export const NEXT_BIG_COST = { label: 'TARI', amount: 205, date: '16 dicembre', setAsideMonthly: 140 } as const;
