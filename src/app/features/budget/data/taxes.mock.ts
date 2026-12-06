import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../shared/ui/tone/tone';

/** A tax due if everything were sold today (5.4 hero breakdown). */
export interface TaxLine {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly tax: number;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  /** Colour of this line's slice in the hero bar (none = not shown). */
  readonly barColor?: string;
}

export const TAX_LINES: readonly TaxLine[] = [
  {
    id: 'etf',
    label: 'ETF e azioni',
    detail: 'guadagno € 1.020 · aliquota 26%',
    tax: 265,
    icon: 'public',
    shape: 'circle',
    tone: 'tertiary',
    barColor: 'var(--mu-tertiary)',
  },
  {
    id: 'crypto',
    label: 'Crypto',
    detail: 'guadagno € 180 · aliquota 33%, senza franchigia',
    tax: 59,
    icon: 'currency_bitcoin',
    shape: 'square',
    tone: 'warning',
    barColor: 'var(--mu-amber)',
  },
  {
    id: 'minus',
    label: 'Minusvalenze da compensare',
    detail: 'nessuna',
    tax: 0,
    icon: 'do_not_disturb_on',
    shape: 'flower',
    tone: 'secondary',
  },
];

export interface AnnualCost {
  readonly id: string;
  readonly label: string;
  readonly amount: number;
  readonly color: string;
}

export const ANNUAL_COSTS: readonly AnnualCost[] = [
  { id: 'ter', label: 'Costi ETF (TER)', amount: 17.4, color: 'var(--mu-primary)' },
  { id: 'ivafe', label: 'Bollo / IVAFE 0,2%', amount: 14.2, color: 'var(--mu-primary-light)' },
  { id: 'bollo-crypto', label: 'Bollo crypto 0,2%', amount: 1.6, color: 'var(--mu-amber)' },
];

/** Annual costs as a share of the portfolio (%). */
export const ANNUAL_COSTS_PCT = 0.26;

export interface TaxDocument {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly icon: string;
  readonly shape: ShapeName;
}

export const TAX_DOCUMENTS: readonly TaxDocument[] = [
  { id: 'rw', label: 'Quadro RW', detail: 'Broker esteri e crypto da dichiarare', icon: 'description', shape: 'circle' },
  { id: 'rt', label: 'Quadro RT', detail: 'Guadagni realizzati nel 2026: € 0', icon: 'receipt_long', shape: 'square' },
];

export const TAX_SUGGESTION =
  "Space Economy costa 0,75% l'anno: esiste un ETF simile allo 0,45%. Vuoi un confronto?";

export const TAX_DISCLAIMER =
  'Stime indicative sulle regole italiane 2026: crypto al 33%, stablecoin in euro conformi MiCA al 26%. Non sostituiscono un commercialista.';
