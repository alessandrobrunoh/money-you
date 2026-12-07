/**
 * What an asset category holds (`role` on `/accounts/{a}/categories`, on `/portfolio` allocation rows and on each
 * holding's category). Categories are named by the user, so every rule that needs to know what a category is (risk,
 * emergency fund, templates) reads the role, never the key. Mirrors `domain/category.rs` in the backend.
 */
export type CategoryRole =
  | 'cash'
  | 'equity'
  | 'bond'
  | 'thematic'
  | 'crypto'
  | 'trading'
  | 'commodity'
  | 'real_estate'
  | 'other';

export interface CategoryRoleOption {
  value: CategoryRole;
  /** Picker label ("Tipo" in the category sheet). */
  label: string;
  /** One line on what goes there. */
  description: string;
  icon: string;
}

/** Every role, in the order the picker shows them. */
export const CATEGORY_ROLES: readonly CategoryRoleOption[] = [
  { value: 'cash', label: 'Liquidità', description: 'Conti, depositi, fondo emergenze', icon: 'savings' },
  { value: 'equity', label: 'Azioni/ETF', description: 'ETF globali, indici, singole azioni', icon: 'show_chart' },
  { value: 'bond', label: 'Obbligazioni', description: 'BTP, ETF obbligazionari, titoli di Stato', icon: 'account_balance' },
  { value: 'thematic', label: 'Tematici', description: 'Settori e temi: semiconduttori, energia…', icon: 'category' },
  { value: 'crypto', label: 'Crypto', description: 'Bitcoin, Ethereum e altre crypto', icon: 'currency_bitcoin' },
  { value: 'trading', label: 'Trading', description: 'Posizioni a breve termine', icon: 'candlestick_chart' },
  { value: 'commodity', label: 'Materie prime', description: 'Oro e ETC su materie prime', icon: 'diamond' },
  { value: 'real_estate', label: 'Immobili', description: 'Case, terreni, fondi immobiliari', icon: 'home' },
  { value: 'other', label: 'Altro', description: 'Fondi pensione, collezioni, tutto il resto', icon: 'more_horiz' },
];

const LABELS = new Map<string, string>(CATEGORY_ROLES.map((r) => [r.value, r.label]));

/** "Azioni/ETF" for `equity`; "Altro" for a missing or unknown role. */
export function categoryRoleLabel(role: string | null | undefined): string {
  return (role && LABELS.get(role)) || 'Altro';
}
