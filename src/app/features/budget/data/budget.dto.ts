/**
 * Budget, recurring costs, loans and taxes API types (`backend/crates/api/src/routes/budget/**`,
 * `routes/portfolio/taxes.rs`). Field names mirror the camelCase JSON; amounts are numbers in EUR, dates ISO strings.
 */

export type CategoryStatus = 'ok' | 'warning' | 'over';

/** `GET /accounts/{id}/budget/{YYYY-MM}` (5.1, decision D5). */
export interface BudgetSummaryDto {
  /** `YYYY-MM`. */
  month: string;
  settingsSource: 'month' | 'inherited' | 'default';
  settingsFrom: string | null;
  expectedIncome: number;
  variableBudget: number;
  /** Fixed costs that fall due in this month (non-monthly ones only in their months). */
  fixedCostsTotal: number;
  /** Monthly average of the fixed costs over a year: the "Costi ricorrenti" total. */
  fixedCostsMonthlyAverage: number;
  fixedCosts: FixedCostItemDto[];
  fixedCostsPctOfIncome: number;
  categories: CategoryUsageDto[];
  categoriesCapTotal: number;
  unallocatedBudget: number;
  uncategorizedSpent: number;
  totalSpent: number;
  remainingBudget: number;
  spentPct: number;
  overBudget: boolean;
  /** D5: `income − fixed costs − variable budget`. */
  availableForPlan: number;
  activePlan: { id: string; number: number; name: string; monthlyAmount: number } | null;
  planMonthlyAmount: number;
  planGap: number;
  planExceedsAvailable: boolean;
  daysInMonth: number;
  daysPassed: number;
}

export interface FixedCostItemDto {
  id: string;
  label: string;
  costGroup: CostGroup;
  amount: number;
  frequency: CostFrequencyDto;
  dueDay: number | null;
  isEstimate: boolean;
  loanId: string | null;
}

export interface CategoryUsageDto {
  id: string;
  label: string;
  icon: string;
  cap: number;
  spent: number;
  remaining: number;
  usedPct: number;
  status: CategoryStatus;
}

/** `GET /accounts/{id}/budget/categories`. */
export interface BudgetCategoryDto {
  id: string;
  label: string;
  icon: string;
  monthlyCap: number;
  sort: number;
}

/** `GET /accounts/{id}/expenses?month=`: newest first. */
export interface ExpenseDto {
  id: string;
  /** `YYYY-MM-DD`. */
  day: string;
  /** EUR, positive. */
  amount: number;
  description: string;
  budgetCategoryId: string | null;
  source: 'manual' | 'sync' | 'import';
  createdBy: string | null;
  createdAt: string;
}

/** Body of `POST /accounts/{id}/expenses` (and, partially, `PATCH …/expenses/{id}`). */
export interface ExpenseInput {
  day: string;
  amount: number;
  /** 1–200 characters. */
  description: string;
  budgetCategoryId: string | null;
}

export type CostGroup ='home' | 'utilities' | 'subscriptions' | 'insurance' | 'loans' | 'taxes' | 'investing' | 'other';
export type CostFrequencyDto = 'monthly' | 'bimonthly' | 'quarterly' | 'semiannual' | 'annual';

/** How many due months each frequency needs (`monthly` needs none). Mirrors `recurring::due_month_count`. */
export const DUE_MONTH_COUNT: Record<CostFrequencyDto, number> = {
  monthly: 0,
  bimonthly: 6,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
};

/** `GET /accounts/{id}/recurring-costs`. */
export interface RecurringCostDto {
  id: string;
  costGroup: CostGroup;
  label: string;
  amount: number;
  frequency: CostFrequencyDto;
  /** 1–12; empty for monthly costs. */
  dueMonths: number[];
  dueDay: number | null;
  isEstimate: boolean;
  loanId: string | null;
  investmentRelated: boolean;
  active: boolean;
  monthlyEquivalent: number;
  yearlyTotal: number;
}

/** Body of `POST` / `PATCH /accounts/{id}/recurring-costs[/{id}]`. */
export interface RecurringCostInput {
  costGroup: CostGroup;
  label: string;
  amount: number;
  frequency: CostFrequencyDto;
  dueMonths: number[];
  dueDay: number | null;
  isEstimate: boolean;
  investmentRelated: boolean;
  active: boolean;
}

/** `GET /accounts/{id}/loans` (residual, interest and progress are computed by the server). */
export interface LoanDto {
  id: string;
  title: string;
  lender: string;
  principal: number;
  tanPct: number;
  taegPct: number;
  instalments: number;
  instalmentAmount: number;
  computedInstalment: number;
  firstDueDate: string;
  paidInstalments: number;
  remainingInstalments: number;
  residual: number;
  paidPct: number;
  interestTotal: number;
  interestPaid: number;
  interestRemaining: number;
  lastDueDate: string | null;
  warning: string | null;
  recurringCostId: string | null;
  createdAt: string;
}

/** Body of `POST /accounts/{id}/loans`. */
export interface LoanInput {
  title: string;
  lender: string;
  principal: number;
  tanPct: number;
  taegPct?: number;
  instalments: number;
  instalmentAmount?: number;
  /** `YYYY-MM-DD`. */
  firstDueDate: string;
  /** Also create the monthly recurring cost that counts the instalment in the fixed costs. */
  createRecurringCost?: boolean;
}

/** Body of `PATCH /accounts/{id}/loans/{id}`: absent fields are kept; the linked cost follows instalment and day. */
export type LoanUpdate = Partial<Omit<LoanInput, 'createRecurringCost'>>;

export interface InstalmentDto {
  number: number;
  dueDate: string;
  amount: number;
  interest: number;
  principal: number;
  residual: number;
}

/** `GET /accounts/{id}/loans/{id}`. */
export interface LoanDetailDto extends LoanDto {
  nextInstalments: InstalmentDto[];
}

/** `GET /accounts/{id}/loans/{id}/schedule`. */
export interface LoanScheduleDto {
  loanId: string;
  computedInstalment: number;
  storedInstalment: number;
  warning: string | null;
  totalInterest: number;
  totalPaid: number;
  instalments: InstalmentDto[];
}

export type TaxRegime = 'standard' | 'government_bond' | 'crypto';

export interface GainLineDto {
  regime: TaxRegime;
  label: string;
  ratePct: number;
  gains: number;
  losses: number;
  net: number;
  tax: number;
  /** Expected from the tax engine update (loss carry-forward): losses of earlier years used on this line. */
  carriedLossesUsed?: number;
}

export interface GainSectionDto {
  lines: GainLineDto[];
  totalTax: number;
}

export interface StampDutyDto {
  ratePct: number;
  securitiesBase: number;
  securities: number;
  cryptoBase: number;
  crypto: number;
  amount: number;
  /** Expected from the tax engine update: the € 34,20 flat duty on bank accounts. */
  bankAccounts?: number;
}

export interface FundCostLineDto {
  holdingId: string;
  name: string;
  value: number;
  terPct: number;
  amount: number;
}

/** `GET /accounts/{id}/taxes?year=` (5.4). Map defensively: the tax engine is gaining fields. */
export interface TaxReportDto {
  year: number;
  stampDuty: StampDutyDto;
  fundCosts: { amount: number; weightedTerPct: number; lines: FundCostLineDto[] };
  realized: GainSectionDto;
  realizedSells: {
    transactionId: string;
    holdingId: string;
    name: string;
    tradeDate: string;
    regime: TaxRegime;
    quantity: number;
    proceeds: number;
    cost: number;
    gain: number;
  }[];
  /** "Se vendessi tutto oggi". */
  unrealized: GainSectionDto;
  totals: {
    portfolioValue: number;
    annualCosts: number;
    annualCostsPct: number;
    realizedTax: number;
    unrealizedTax: number;
  };
  notes: string[];
  /** Expected from the tax engine update: losses still available to offset future gains. */
  lossesCarriedForward?: number;
}
