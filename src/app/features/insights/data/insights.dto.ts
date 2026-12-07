/**
 * API shapes read by Statistiche (2.3) and Rischio (2.4), beyond the portfolio types in `core/data/portfolio.models`.
 * Mirrors `routes/plans/monthly.rs`, `routes/budget/month.rs`, `routes/portfolio/{taxes,transactions}.rs` and
 * `routes/goals`. Only the fields these screens use are typed.
 */

/** `GET /accounts/{a}/monthly-runs` (last 12, newest first). */
export interface MonthlyRunSummaryDto {
  id: string;
  /** `YYYY-MM`. */
  month: string;
  status: 'open' | 'closed';
  totalAmount: number;
  progress: {
    planned: number;
    done: number;
    itemsDone: number;
    itemsTotal: number;
    /** Every item of the month is done. */
    completed: boolean;
    /** The month is over (or closed) and not completed: "sotto il piano". */
    underPlan: boolean;
    /** Amount of the skipped items. */
    skipped: number;
  };
}

/** `GET /accounts/{a}/budget/{YYYY-MM}`. */
export interface BudgetMonthDto {
  month: string;
  expectedIncome: number;
  variableBudget: number;
  /** Fixed costs falling due this month. */
  fixedCostsTotal: number;
  /** Monthly average of the active fixed costs (the "Costi ricorrenti" total). */
  fixedCostsMonthlyAverage?: number;
  planMonthlyAmount: number | null;
}

/** `GET /accounts/{a}/taxes`. */
export interface TaxReportDto {
  year: number;
  stampDuty: { ratePct: number; amount: number };
  fundCosts: { amount: number; weightedTerPct: number };
  realized: { totalTax: number };
  totals: { portfolioValue: number; annualCosts: number; annualCostsPct: number };
}

/** `GET /accounts/{a}/transactions`. */
export interface TransactionDto {
  id: string;
  holdingId: string;
  kind: string;
  tradeDate: string;
  amount: number;
  fees: number;
  taxes: number;
  reversalOf: string | null;
  reversedBy: string | null;
}

export interface TransactionPageDto {
  items: TransactionDto[];
  nextCursor: string | null;
}

/** `GET /accounts/{a}/goals`. */
export interface GoalDto {
  id: string;
  name: string;
  kind: string;
  holdingPolicy: string;
  targetAmount: number;
  savedAmount: number;
  achievedAt: string | null;
  archivedAt: string | null;
}

export interface GoalListDto {
  goals: GoalDto[];
}
