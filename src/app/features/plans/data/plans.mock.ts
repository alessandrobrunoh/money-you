/** Mock data for 4.1 I miei piani, 4.2 Nuovo piano and 4.3 Approva piano. */

export interface PlanSlice {
  label: string;
  pct: number;
  /** CSS colour (token). */
  color: string;
  /** Hidden from the legend (rest of the 12 voci). */
  hideInLegend?: boolean;
}

export interface ActivePlan {
  name: string;
  version: string;
  meta: string;
  monthly: number;
  items: number;
  slices: PlanSlice[];
}

export interface PlanDiff {
  label: string;
  tone: 'success' | 'error';
}

export interface DraftPlan {
  name: string;
  meta: string;
  diffs: PlanDiff[];
  cosign: string;
}

export interface PlanHistoryEntry {
  id: string;
  title: string;
  period: string;
  /** Annualised return, percent. */
  returnPct: number;
  shape: 'circle' | 'square';
}

export const ACTIVE_PLAN: ActivePlan = {
  name: 'Crescita 2026',
  version: 'v3',
  meta: 'v3 · in vigore dal 1 mar 2026 · € 1.000/mese',
  monthly: 1000,
  items: 12,
  slices: [
    { label: 'FTSE All-World', pct: 44, color: 'var(--mu-primary)' },
    { label: 'Temi (cyber, grid, chip, space)', pct: 12, color: 'var(--mu-tertiary)' },
    { label: 'Crypto L1', pct: 4, color: 'var(--mu-amber)' },
    { label: 'Risparmio', pct: 18, color: 'var(--mu-primary-light)' },
    { label: 'Spese e trading', pct: 22, color: 'var(--mu-surface-container-lowest)', hideInLegend: true },
  ],
};

export const DRAFT_PLAN: DraftPlan = {
  name: 'Globale + Nasdaq 2027',
  meta: 'v4 · bozza di Papà · partirebbe il 1 gen 2027',
  diffs: [
    { label: '+ Nasdaq 100', tone: 'success' },
    { label: '+ Emergenti', tone: 'success' },
    { label: '+ BTP, Oro', tone: 'success' },
    { label: '− temi', tone: 'error' },
  ],
  cosign: "Conto cointestato: serve anche l'ok di Mamma",
};

export const PLAN_HISTORY: PlanHistoryEntry[] = [
  { id: 'v2', title: 'v2 · Base + temi', period: 'mar 2025 – feb 2026', returnPct: 8.4, shape: 'circle' },
  { id: 'v1', title: 'v1 · Primo PAC', period: 'gen 2024 – feb 2025', returnPct: 11.2, shape: 'square' },
];

/* ---------------------------------------------------------------- 4.2 builder */

export interface AllocationRow {
  id: string;
  name: string;
  detail: string;
  pct: number;
  color: string;
}

export type PlanTemplateId = 'active' | '60-40' | 'world';

export interface PlanTemplate {
  id: PlanTemplateId;
  label: string;
  icon?: string;
  rows: AllocationRow[];
}

/** Monthly amount split by the draft and money left free by the budget. */
export const BUILDER_MONTHLY = 1000;
export const BUILDER_FREE_BUDGET = 1450;

/** Bozza v4 "Globale + Nasdaq 2027". */
export const DRAFT_ROWS: AllocationRow[] = [
  { id: 'msci', name: 'MSCI World', detail: 'ETF · SWDA · Scalable · PAC 2', pct: 35, color: 'var(--mu-primary)' },
  { id: 'ndx', name: 'Nasdaq 100', detail: 'ETF · CNDX · Scalable · PAC 2', pct: 15, color: 'var(--mu-primary-light)' },
  { id: 'em', name: 'Mercati emergenti', detail: 'ETF · EIMI · Scalable', pct: 8, color: 'var(--mu-tertiary)' },
  { id: 'btp', name: 'BTP Valore 2030', detail: 'Obbligazione · Fineco', pct: 7, color: 'var(--mu-secondary)' },
  { id: 'crypto', name: 'Bitcoin + Ethereum', detail: 'Crypto L1 · Kraken · 70/30', pct: 5, color: 'var(--mu-amber)' },
  { id: 'gold', name: 'Oro fisico', detail: 'ETC · SGLD · Trade Republic', pct: 3, color: 'var(--mu-gold)' },
  { id: 'cash', name: 'Liquidità e spese', detail: 'Revolut · salvadanaio + conto', pct: 27, color: 'var(--mu-outline-variant)' },
];

export const PLAN_TEMPLATES: PlanTemplate[] = [
  {
    id: 'active',
    label: 'Copia piano attivo',
    icon: 'content_copy',
    rows: [
      { id: 'ftse', name: 'FTSE All-World', detail: 'ETF · VWCE · Trade Republic · PAC 2', pct: 44, color: 'var(--mu-primary)' },
      { id: 'themes', name: 'ETF tematici', detail: 'Cyber, grid, chip, space · Trade Republic', pct: 12, color: 'var(--mu-tertiary)' },
      { id: 'crypto', name: 'Crypto L1', detail: 'BTC, ETH, SOL, LINK · Kraken', pct: 4, color: 'var(--mu-amber)' },
      { id: 'save', name: 'Risparmio Revolut', detail: 'Revolut · salvadanaio', pct: 18, color: 'var(--mu-primary-light)' },
      { id: 'cash', name: 'Spese e trading', detail: 'Revolut · Kraken', pct: 22, color: 'var(--mu-outline-variant)' },
    ],
  },
  {
    id: '60-40',
    label: '60/40',
    rows: [
      { id: 'msci', name: 'MSCI World', detail: 'ETF · SWDA · Scalable · PAC 2', pct: 60, color: 'var(--mu-primary)' },
      { id: 'agg', name: 'Obbligazioni globali', detail: 'ETF · AGGH · Scalable', pct: 40, color: 'var(--mu-secondary)' },
    ],
  },
  {
    id: 'world',
    label: 'Tutto mondo',
    rows: [
      { id: 'ftse', name: 'FTSE All-World', detail: 'ETF · VWCE · Trade Republic · PAC 2', pct: 80, color: 'var(--mu-primary)' },
      { id: 'cash', name: 'Liquidità e spese', detail: 'Revolut · salvadanaio + conto', pct: 20, color: 'var(--mu-outline-variant)' },
    ],
  },
];

/* ---------------------------------------------------------------- 4.3 approval */

export interface PlanChange {
  label: string;
  pct: number;
  /** Change in points vs v3. */
  delta: number;
}

export interface PlanEffect {
  label: string;
  value: string;
  was: string;
}

export interface PlanNote {
  icon: string;
  text: string;
}

export interface PlanApprover {
  name: string;
  initials: string;
  shape: 'cookie' | 'flower';
  tone: 'primary' | 'tertiary';
  approved: boolean;
  note: string;
}

export const PLAN_CHANGES: PlanChange[] = [
  { label: 'MSCI World (era FTSE All-World)', pct: 35, delta: -9 },
  { label: 'Nasdaq 100', pct: 15, delta: 15 },
  { label: 'Mercati emergenti', pct: 8, delta: 8 },
  { label: 'BTP Valore', pct: 7, delta: 7 },
  { label: 'Crypto L1', pct: 5, delta: 1 },
  { label: 'Oro (ETC)', pct: 3, delta: 3 },
  { label: 'ETF tematici', pct: 0, delta: -12 },
  { label: 'Liquidità e spese', pct: 27, delta: -11 },
];

export const PLAN_EFFECTS: PlanEffect[] = [
  { label: 'Costo annuo', value: '0,21%', was: 'era 0,34%' },
  { label: 'Rischio', value: '6 / 10', was: 'era 7 / 10' },
];

export const PLAN_NOTES: PlanNote[] = [
  { icon: 'event', text: 'Parte il 1 gennaio 2027. Dicembre resta con v3.' },
  { icon: 'history', text: 'v3 va nello storico, puoi sempre consultarla.' },
  { icon: 'lock', text: 'Le posizioni attuali non vengono vendute: cambia solo dove vanno i nuovi soldi.' },
];

export const PLAN_APPROVERS: PlanApprover[] = [
  { name: 'Papà', initials: 'P', shape: 'cookie', tone: 'primary', approved: true, note: 'Approvato ora' },
  { name: 'Mamma', initials: 'M', shape: 'flower', tone: 'tertiary', approved: false, note: 'In attesa · notificata' },
];
