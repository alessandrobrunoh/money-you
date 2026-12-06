import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** A spending category with a monthly cap (5.1 "Categorie · tetto in €"). */
export interface BudgetCategory {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly shape: ShapeName;
  /** Spent so far this month, €. */
  readonly spent: number;
  /** Monthly cap, €. */
  readonly cap: number;
}

/** Month summary of 5.1 "Budget di dicembre". */
export interface BudgetMonth {
  readonly monthName: string;
  readonly daysInMonth: number;
  readonly daysPassed: number;
  /** Expected income (salary + garage rent). */
  readonly income: number;
  /** Fixed costs: rent, bills, loan instalments, taxes. */
  readonly fixedCosts: number;
  /** Variable budget: the overall cap for the categories. */
  readonly variableBudget: number;
  /** Target: fixed costs should stay under this share of income (%). */
  readonly fixedCostsTargetPct: number;
  /** Fixed costs growth vs 6 months ago (%). */
  readonly fixedCostsTrendPct: number;
}

export const BUDGET_MONTH: BudgetMonth = {
  monthName: 'dicembre',
  daysInMonth: 31,
  daysPassed: 26,
  income: 2480,
  fixedCosts: 1030,
  variableBudget: 1450,
  fixedCostsTargetPct: 42,
  fixedCostsTrendPct: 4,
};

export const BUDGET_CATEGORIES: readonly BudgetCategory[] = [
  { id: 'cibo', label: 'Cibo e spesa', icon: 'restaurant', shape: 'cookie', spent: 312, cap: 400 },
  { id: 'trasporti', label: 'Trasporti', icon: 'directions_car', shape: 'square', spent: 148, cap: 200 },
  { id: 'svago', label: 'Svago', icon: 'sports_esports', shape: 'circle', spent: 210, cap: 140 },
  { id: 'shopping', label: 'Shopping', icon: 'shopping_bag', shape: 'gem', spent: 96, cap: 250 },
  { id: 'salute', label: 'Salute', icon: 'health_and_safety', shape: 'leaf', spent: 42, cap: 120 },
  { id: 'regali', label: 'Regali', icon: 'redeem', shape: 'flower', spent: 30, cap: 200 },
];

/** Share of each category's unused headroom that "Riduci tetti" gives back to investing. */
export const CAP_REDUCTION_SHARE = 0.5;
