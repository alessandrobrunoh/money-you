import { CategoryId } from '../../../core/models/finance';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** One position inside a category (2.2 "Posizioni in …"). */
export interface CategoryPosition {
  name: string;
  detail: string;
  value: number;
  /** Weight inside the category, percent. */
  weightPct: number;
  icon?: string;
  /** Text glyph instead of an icon (₿, Ξ…). */
  glyph?: string;
  shape: ShapeName;
  /** Category-palette colour used by the icon, the mini bar and the donut slice. */
  color: string;
}

/** Yearly cost / tax row (2.2 "Costi e tasse della categoria"). */
export interface CategoryCost {
  label: string;
  detail: string;
  icon: string;
  amount: number;
  /** Impact on the category value, percent (negative). */
  impactPct: number;
}

/** Agent banner for the category. */
export interface CategorySuggestion {
  text: string;
  /** Button label; omit for an informational banner. */
  action?: string;
  /** Label once the action has been applied. */
  doneLabel?: string;
}

export interface CategoryDetail {
  id: CategoryId;
  /** Lower-case label used in "Posizioni in liquidità". */
  name: string;
  /** Gross yearly return, percent. */
  grossReturnPct: number;
  /** Gross income of the last 12 months in euro (interest, gains); net = gross − costs. */
  grossIncome: number;
  positions: CategoryPosition[];
  costs: CategoryCost[];
  suggestion: CategorySuggestion;
}

const P = 'var(--mu-primary)';
const CASH = 'var(--mu-cat-cash)';
const TER = 'var(--mu-tertiary)';
const AMBER = 'var(--mu-cat-crypto)';

/** Mock detail per category. Liquidità copies mockup 2.2; the others follow the same structure. */
export const CATEGORY_DETAILS: Record<CategoryId, CategoryDetail> = {
  liquidita: {
    id: 'liquidita',
    name: 'liquidità',
    grossReturnPct: 2.9,
    grossIncome: 97,
    positions: [
      { name: 'Conto deposito Illimity', detail: 'vincolato 12 mesi · 3,25%', value: 3000, weightPct: 64.8, icon: 'lock', shape: 'cookie', color: P },
      { name: 'Conto corrente Fineco', detail: 'fondo emergenze', value: 1200, weightPct: 25.9, icon: 'account_balance', shape: 'square', color: CASH },
      { name: 'XEON · ETF monetario', detail: 'Xtrackers €STR', value: 430, weightPct: 9.3, icon: 'show_chart', shape: 'circle', color: TER },
    ],
    costs: [
      { label: 'Imposta di bollo', detail: '0,20% sul conto deposito', icon: 'receipt_long', amount: 6, impactPct: -0.13 },
      { label: 'Ritenuta sugli interessi', detail: '26% su € 97 lordi', icon: 'percent', amount: 25.22, impactPct: -0.54 },
    ],
    suggestion: {
      text: 'Versa 62 € sul conto deposito con il prossimo piano per tornare in target.',
      action: 'Aggiungi al piano',
      doneLabel: 'Aggiunto al piano',
    },
  },
  'etf-core': {
    id: 'etf-core',
    name: 'ETF core',
    grossReturnPct: 8.1,
    grossIncome: 416.5,
    positions: [
      { name: 'VWCE · FTSE All-World', detail: 'Vanguard · accumulazione', value: 4280, weightPct: 83.2, icon: 'public', shape: 'cookie', color: P },
      { name: 'CSPX · S&P 500', detail: 'iShares · accumulazione', value: 862, weightPct: 16.8, icon: 'show_chart', shape: 'square', color: CASH },
    ],
    costs: [
      { label: 'Costi dei fondi (TER)', detail: '0,19% medio ponderato', icon: 'percent', amount: 9.77, impactPct: -0.19 },
      { label: 'Imposta di bollo', detail: '0,20% sul controvalore', icon: 'receipt_long', amount: 10.28, impactPct: -0.2 },
    ],
    suggestion: {
      text: 'ETF core sotto il target: versa 299 € in VWCE con il prossimo piano per recuperare.',
      action: 'Aggiungi al piano',
      doneLabel: 'Aggiunto al piano',
    },
  },
  tematici: {
    id: 'tematici',
    name: 'tematici',
    grossReturnPct: 11.4,
    grossIncome: 176.47,
    positions: [
      { name: 'SMH · Semiconduttori', detail: 'VanEck', value: 520, weightPct: 33.6, icon: 'memory', shape: 'cookie', color: P },
      { name: 'ISPY · Cybersecurity', detail: 'L&G', value: 410, weightPct: 26.5, icon: 'security', shape: 'square', color: CASH },
      { name: 'INRG · Energia pulita', detail: 'iShares', value: 338, weightPct: 21.8, icon: 'bolt', shape: 'circle', color: TER },
      { name: 'RBOT · Robotica', detail: 'iShares', value: 280, weightPct: 18.1, icon: 'precision_manufacturing', shape: 'flower', color: AMBER },
    ],
    costs: [
      { label: 'Costi dei fondi (TER)', detail: '0,45% medio ponderato', icon: 'percent', amount: 6.97, impactPct: -0.45 },
      { label: 'Imposta di bollo', detail: '0,20% sul controvalore', icon: 'receipt_long', amount: 3.1, impactPct: -0.2 },
    ],
    suggestion: {
      text: 'Tematici entro la tolleranza (+0,8 pt): nessuna azione necessaria questo mese.',
    },
  },
  crypto: {
    id: 'crypto',
    name: 'crypto',
    grossReturnPct: -5.4,
    grossIncome: -39.74,
    positions: [
      { name: 'Bitcoin', detail: 'Binance · 0,0045 BTC', value: 412, weightPct: 56, glyph: '₿', shape: 'cookie', color: AMBER },
      { name: 'Ethereum', detail: 'Binance · 0,062 ETH', value: 198, weightPct: 26.9, glyph: 'Ξ', shape: 'square', color: P },
      { name: 'Solana', detail: 'Kraken · 0,48 SOL', value: 84, weightPct: 11.4, icon: 'token', shape: 'circle', color: TER },
      { name: 'USDC', detail: 'Kraken · stablecoin', value: 42, weightPct: 5.7, icon: 'paid', shape: 'flower', color: CASH },
    ],
    costs: [
      { label: 'Commissioni exchange', detail: '0,10% per ordine', icon: 'swap_horiz', amount: 0.74, impactPct: -0.1 },
      { label: 'Spread medio', detail: '0,50% sugli acquisti', icon: 'percent', amount: 3.68, impactPct: -0.5 },
    ],
    suggestion: {
      text: "Crypto sopra il target: l'agente propone una pausa sugli acquisti per 2 mesi.",
      action: 'Applica pausa',
      doneLabel: 'Pausa attiva',
    },
  },
  trading: {
    id: 'trading',
    name: 'trading',
    grossReturnPct: -12,
    grossIncome: -21,
    positions: [
      { name: 'Azioni singole', detail: 'Revolut · 3 titoli', value: 175, weightPct: 100, icon: 'candlestick_chart', shape: 'cookie', color: P },
    ],
    costs: [
      { label: 'Commissioni ordini', detail: '4 ordini · € 1 ciascuno', icon: 'swap_horiz', amount: 4, impactPct: -2.29 },
      { label: 'Imposta di bollo', detail: '0,20% sul controvalore', icon: 'receipt_long', amount: 0.35, impactPct: -0.2 },
    ],
    suggestion: {
      text: "Trading entro la tolleranza (−0,2 pt): l'agente non propone cambi.",
    },
  },
};
