/** Mock data for 4.5 Target: per-instrument targets grouped by portfolio category. */
import type { CategoryId } from '../../../core/models/finance';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';

export interface TargetItem {
  id: string;
  label: string;
  /** Slider value (percent, or months for the cushion). */
  value: number;
  max: number;
  step: number;
  /** `months`: value is months of expenses; `pctPerUnit` converts it to portfolio percent. */
  unit?: 'months';
  pctPerUnit?: number;
}

export interface TargetGroup {
  category: CategoryId;
  /** Overrides the category label from the store (mockup: "ETF tematici"). */
  label?: string;
  shape: ShapeName;
  items: TargetItem[];
}

export const TARGET_GROUPS: TargetGroup[] = [
  {
    category: 'liquidita',
    shape: 'cookie',
    items: [
      // 6 months of expenses ≈ 20% of the portfolio
      { id: 'cushion', label: 'Cuscinetto (mesi di spese)', value: 6, max: 12, step: 1, unit: 'months', pctPerUnit: 20 / 6 },
      { id: 'savings', label: 'Risparmio Revolut', value: 18, max: 50, step: 1 },
    ],
  },
  {
    category: 'etf-core',
    shape: 'square',
    items: [{ id: 'ftse', label: 'FTSE All-World', value: 44, max: 50, step: 1 }],
  },
  {
    category: 'tematici',
    label: 'ETF tematici',
    shape: 'circle',
    items: [
      { id: 'cyber', label: 'Cybersecurity', value: 3, max: 10, step: 0.5 },
      { id: 'grid', label: 'Smart Grid', value: 3, max: 10, step: 0.5 },
      { id: 'semi', label: 'Semiconduttori', value: 3, max: 10, step: 0.5 },
      { id: 'space', label: 'Space Economy', value: 3, max: 10, step: 0.5 },
    ],
  },
  {
    category: 'crypto',
    shape: 'gem',
    items: [
      { id: 'btc', label: 'Bitcoin', value: 2, max: 5, step: 0.1 },
      { id: 'eth', label: 'Ethereum', value: 1, max: 5, step: 0.1 },
      { id: 'sol', label: 'Solana', value: 0.6, max: 5, step: 0.1 },
      { id: 'link', label: 'Chainlink', value: 0.4, max: 5, step: 0.1 },
    ],
  },
  {
    category: 'trading',
    shape: 'leaf',
    items: [{ id: 'trading', label: 'Trading', value: 2, max: 10, step: 0.5 }],
  },
];

/** Drift tolerance in points ("± 2 pt"). */
export const TARGET_TOLERANCE = { value: 2, max: 5, step: 0.5 };
