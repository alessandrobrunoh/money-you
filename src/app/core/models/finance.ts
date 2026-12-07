/** Domain models shared across features. Feature-specific models live in each feature's `data/` folder. */

/**
 * Key of an asset category (`liquidita`, `etf-core`… for the defaults of a new account). Categories are defined per
 * account by the user (`/accounts/{id}/categories`), so any slug is possible.
 */
export type CategoryId = string;

export interface AssetCategory {
  /** Category key, used in URLs (`/home/allocation/:key`). */
  id: CategoryId;
  /** Category UUID (holdings, plan targets). */
  categoryId: string;
  label: string;
  /** CSS colour (see `core/data/category-colors.ts`). */
  color: string;
  /** What the category holds (`cash`, `equity`, `crypto`…), see `core/data/category-roles.ts`. */
  role?: string;
  value: number;
  /** Current share of the portfolio, in percent. */
  actualPct: number;
  /** Target share from the active plan, in percent. */
  targetPct: number;
  /** The active plan gives this category a target (`targetPct` is 0 otherwise). */
  hasTarget?: boolean;
  /** `actualPct − targetPct` as the server computes it (one decimal); `null` without a target. */
  deviationPts?: number | null;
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
