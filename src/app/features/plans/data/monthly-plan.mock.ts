/** Mock data for 4.4 Piano di dicembre. */
import type { TimelineItem } from '../../../shared/charts';

export type MonthlyItemState = 'done' | 'todo' | 'paused';

export interface MonthlyPlanItem {
  id: string;
  name: string;
  detail: string;
  amount: number;
  state: MonthlyItemState;
}

export interface MonthlyPlanSection {
  id: 'budget' | 'risparmio' | 'investimenti';
  title: string;
  /** Monthly budget of the section as set in the plan (header badge). */
  budget: number;
  items: MonthlyPlanItem[];
}

export const MONTHLY_PLAN = {
  title: 'Piano di dicembre',
  subtitle: 'Famiglia · 4 conti',
  planName: 'Crescita 2026',
  planVersion: 'v3',
  daysLeft: 24,
};

export const MONTHLY_SECTIONS: MonthlyPlanSection[] = [
  {
    id: 'budget',
    title: 'Budget',
    budget: 200,
    items: [
      { id: 'spese', name: 'Spese variabili', detail: 'tetto da Budget mensile · Revolut · conto', amount: 200, state: 'done' },
    ],
  },
  {
    id: 'risparmio',
    title: 'Risparmio',
    budget: 180,
    items: [{ id: 'risparmio', name: 'Risparmio Revolut', detail: '18% · Revolut · salvadanaio', amount: 180, state: 'done' }],
  },
  {
    id: 'investimenti',
    title: 'Investimenti',
    budget: 600,
    items: [
      { id: 'ftse', name: 'FTSE All-World', detail: '44% · Trade Republic · PAC 2 dic', amount: 440, state: 'done' },
      { id: 'cyber', name: 'Cybersecurity', detail: '3% · Trade Republic · PAC', amount: 30, state: 'done' },
      { id: 'grid', name: 'Smart Grid', detail: '3% · Trade Republic · PAC', amount: 30, state: 'done' },
      { id: 'semi', name: 'Semiconduttori', detail: '3% · Trade Republic', amount: 30, state: 'todo' },
      { id: 'space', name: 'Space Economy', detail: '3% · Trade Republic', amount: 30, state: 'todo' },
      { id: 'btc', name: 'Bitcoin', detail: '2% · Kraken · in pausa? vedi agente', amount: 20, state: 'paused' },
      { id: 'eth', name: 'Ethereum', detail: '1% · Kraken', amount: 10, state: 'todo' },
      { id: 'sol', name: 'Solana', detail: '0,6% · Kraken', amount: 6, state: 'todo' },
      { id: 'link', name: 'Chainlink', detail: '0,4% · Kraken', amount: 4, state: 'todo' },
      { id: 'trading', name: 'Trading', detail: '2% · Kraken', amount: 20, state: 'done' },
    ],
  },
];

/** Jan–Nov of the last 12 months (December is the current month, added live). */
export const PAST_MONTHS: TimelineItem[] = [
  { label: 'G', name: 'gennaio', state: 'done' },
  { label: 'F', name: 'febbraio', state: 'done' },
  { label: 'M', name: 'marzo', state: 'done' },
  { label: 'A', name: 'aprile', state: 'done' },
  { label: 'M', name: 'maggio', state: 'missed' },
  { label: 'G', name: 'giugno', state: 'done' },
  { label: 'L', name: 'luglio', state: 'done' },
  { label: 'A', name: 'agosto', state: 'done' },
  { label: 'S', name: 'settembre', state: 'missed' },
  { label: 'O', name: 'ottobre', state: 'done' },
  { label: 'N', name: 'novembre', state: 'missed' },
];

/** "9 su 12 completi" as shown by the mockup for the months before December. */
export const COMPLETED_MONTHS_BEFORE = 9;
