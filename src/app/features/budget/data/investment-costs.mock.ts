import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTextTone, MuTone } from '../../../shared/ui/tone/tone';

export interface MonthlyCost {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  /** € per month. */
  readonly amount: number;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  readonly note?: string;
  readonly noteTone?: MuTextTone;
  /** Which KPI tile this cost rolls up into. */
  readonly bucket: CostBucketId;
}

export type CostBucketId = 'subscriptions' | 'taxes' | 'funds' | 'broker';

export interface CostBucket {
  readonly id: CostBucketId;
  readonly label: string;
  readonly color: string;
}

/** KPI tiles, in the order of the hero bar. */
export const COST_BUCKETS: readonly CostBucket[] = [
  { id: 'subscriptions', label: 'Abbonamenti', color: 'var(--mu-primary)' },
  { id: 'taxes', label: 'Tasse accantonate', color: 'var(--mu-tertiary)' },
  { id: 'funds', label: 'Costi dei fondi', color: 'var(--mu-primary-light)' },
  { id: 'broker', label: 'Broker e cambio', color: 'var(--mu-amber)' },
];

export interface CostSection {
  readonly id: string;
  readonly title: string;
  readonly items: readonly MonthlyCost[];
}

export const COST_SECTIONS: readonly CostSection[] = [
  {
    id: 'subscriptions',
    title: 'Abbonamenti',
    items: [
      {
        id: 'tradingview',
        label: 'TradingView Essential',
        detail: 'rinnovo il 12 · mensile',
        amount: 14.95,
        icon: 'candlestick_chart',
        shape: 'circle',
        tone: 'error',
        note: 'usato 3 volte',
        noteTone: 'error',
        bucket: 'subscriptions',
      },
      {
        id: 'app-pro',
        label: 'Questa app · Pro',
        detail: 'agente AI e report',
        amount: 6.99,
        icon: 'stars',
        shape: 'square',
        tone: 'success',
        note: 'ogni giorno',
        noteTone: 'success',
        bucket: 'subscriptions',
      },
      {
        id: 'sole24ore',
        label: 'Il Sole 24 Ore digitale',
        detail: 'annuale · € 35,88',
        amount: 2.99,
        icon: 'newspaper',
        shape: 'flower',
        tone: 'error',
        note: 'usato 1 volta',
        noteTone: 'error',
        bucket: 'subscriptions',
      },
    ],
  },
  {
    id: 'investing',
    title: 'Costi di investimento',
    items: [
      { id: 'ter', label: 'TER degli ETF', detail: '0,19% medio pesato', amount: 8.2, icon: 'percent', shape: 'circle', tone: 'secondary', note: 'maturato', bucket: 'funds' },
      { id: 'pac', label: 'Commissioni PAC', detail: '6 ordini × € 0,95', amount: 5.7, icon: 'shopping_cart', shape: 'square', tone: 'secondary', bucket: 'broker' },
      { id: 'fx', label: 'Spread e cambio valuta', detail: 'crypto e ETF in USD', amount: 1.97, icon: 'currency_exchange', shape: 'flower', tone: 'secondary', note: 'stima', bucket: 'broker' },
    ],
  },
  {
    id: 'taxes',
    title: 'Tasse',
    items: [
      { id: 'bollo', label: 'Imposta di bollo', detail: '0,20% · addebito trimestrale', amount: 2.07, icon: 'receipt_long', shape: 'circle', tone: 'secondary', note: 'prossimo: 31 dic', bucket: 'taxes' },
      { id: 'plusvalenze', label: 'Accantonamento plusvalenze', detail: '26% / 12,5% sui guadagni', amount: 14.8, icon: 'savings', shape: 'square', tone: 'secondary', note: 'fondo tasse', bucket: 'taxes' },
      { id: 'tobin', label: 'Tobin tax e IVAFE', detail: 'su acquisti titoli esteri', amount: 0.73, icon: 'account_balance', shape: 'flower', tone: 'secondary', bucket: 'taxes' },
    ],
  },
];

export const COSTS_CONTEXT = {
  monthName: 'dicembre',
  accounts: 4,
  /** Monthly contribution (to express costs as a share of it). */
  monthlyContribution: 1000,
  /** Investment costs (TER, broker, taxes on securities) as a share of the portfolio per year (%). */
  annualPortfolioPct: 0.47,
  /** Subscriptions the agent suggests cutting. */
  rarelyUsed: ['tradingview', 'sole24ore'],
  /** Agent estimate of what cutting them is worth in 20 years. */
  cutGain20y: 7400,
} as const;
