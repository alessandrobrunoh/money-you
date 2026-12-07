/**
 * Colours of the asset categories. The API stores a colour token per category (`cash`, `etf`, `thematic`, `crypto`,
 * `trading` for the defaults of a new account); the user can pick any token of {@link CATEGORY_COLORS} or a hex value.
 */

export interface CategoryColorOption {
  /** Token saved on the category (at most 30 characters). */
  value: string;
  /** Accessible name in Italian. */
  label: string;
  /** CSS colour. */
  css: string;
}

/** The colours offered when creating or editing a category, defaults first. */
export const CATEGORY_COLORS: readonly CategoryColorOption[] = [
  { value: 'etf', label: 'Viola', css: 'var(--mu-cat-etf)' },
  { value: 'cash', label: 'Lilla', css: 'var(--mu-cat-cash)' },
  { value: 'thematic', label: 'Prugna', css: 'var(--mu-cat-thematic)' },
  { value: 'crypto', label: 'Ambra', css: 'var(--mu-cat-crypto)' },
  { value: 'trading', label: 'Grigio', css: 'var(--mu-cat-trading)' },
  { value: 'success', label: 'Verde', css: 'var(--mu-success)' },
  { value: 'success-light', label: 'Verde chiaro', css: 'var(--mu-success-light)' },
  { value: 'gold', label: 'Oro', css: 'var(--mu-gold)' },
  { value: 'warning', label: 'Ruggine', css: 'var(--mu-warning)' },
  { value: 'error', label: 'Rosso', css: 'var(--mu-error)' },
  { value: 'secondary', label: 'Ardesia', css: 'var(--mu-secondary)' },
  { value: 'outline', label: 'Grigio scuro', css: 'var(--mu-outline)' },
];

const BY_TOKEN = new Map(CATEGORY_COLORS.map((c) => [c.value, c.css]));

/** Category colour token from the API → CSS colour. Unknown tokens fall back to a neutral chart colour. */
export function categoryColor(token: string | null | undefined): string {
  if (!token) return 'var(--mu-outline-variant)';
  const known = BY_TOKEN.get(token);
  if (known) return known;
  if (/^#[0-9a-f]{3,8}$/i.test(token)) return token;
  return /^[a-z0-9-]+$/.test(token) ? `var(--mu-cat-${token}, var(--mu-neutral-chart))` : 'var(--mu-neutral-chart)';
}

/** A colour for a new category: the first one no other category uses yet. */
export function nextCategoryColor(used: readonly string[]): string {
  return (CATEGORY_COLORS.find((c) => !used.includes(c.value)) ?? CATEGORY_COLORS[0]).value;
}
