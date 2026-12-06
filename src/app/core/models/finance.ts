/** Domain models shared across features. Feature-specific models live in each feature's `data/` folder. */

export type CategoryId = 'liquidita' | 'etf-core' | 'tematici' | 'crypto' | 'trading';

export interface AssetCategory {
  id: CategoryId;
  label: string;
  /** CSS colour (a `var(--mu-cat-…)` token). */
  color: string;
  value: number;
  /** Current share of the portfolio, in percent. */
  actualPct: number;
  /** Target share from the active plan, in percent. */
  targetPct: number;
  positions: number;
}

export type Tone = 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'neutral';

export interface Person {
  id: string;
  name: string;
  initials: string;
  tone: Tone;
  role: string;
}

export type AccountKind = 'personal' | 'joint' | 'child' | 'sandbox';

export interface Account {
  id: string;
  name: string;
  initials: string;
  kind: AccountKind;
  value: number;
  /** Short description, e.g. "solo tu", "tu e Mamma", "6 anni · PAC". */
  caption: string;
  /** Longer description used in lists, e.g. "Fineco · Binance · Illimity". */
  detail: string;
  owners: string[];
  tone: Tone;
}

export interface Point {
  label: string;
  value: number;
}
