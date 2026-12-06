/**
 * Shared data shapes for the chart components.
 * Colours are any CSS colour value; prefer tokens, e.g. `'var(--mu-cat-etf)'`.
 */

/** A slice of a part-to-whole chart (donut, stacked bar, legend). */
export interface ChartSegment {
  /** Raw value (any unit); slices are drawn proportionally to the total. */
  value: number;
  /** CSS colour, e.g. `var(--mu-cat-crypto)`. */
  color: string;
  /** Human label, used by legends and the automatic aria-label. */
  label?: string;
}

/** Semantic tone for values in legends / bar lists. */
export type ChartTone = 'default' | 'variant' | 'primary' | 'success' | 'error' | 'warning';

/** CSS colour for a tone (text colours). */
export function toneColor(tone: ChartTone | undefined): string | null {
  switch (tone) {
    case 'variant':
      return 'var(--mu-on-surface-variant)';
    case 'primary':
      return 'var(--mu-primary)';
    case 'success':
      return 'var(--mu-success)';
    case 'error':
      return 'var(--mu-error)';
    case 'warning':
      return 'var(--mu-warning)';
    default:
      return null;
  }
}
