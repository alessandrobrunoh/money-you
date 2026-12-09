/**
 * Plans API types (`backend/crates/api/src/routes/plans/**`): plan versions, approvals, the monthly run and
 * rebalancing. Amounts are EUR numbers, percentages are points (44 = 44%).
 */

export type PlanStatus = 'draft' | 'pending_approval' | 'scheduled' | 'active' | 'archived' | 'rejected' | 'withdrawn';
export type PlanItemKind = 'spending' | 'savings' | 'investment' | 'trading';

export interface PlanSummaryDto {
  id: string;
  number: number;
  name: string;
  note: string | null;
  status: PlanStatus;
  monthlyAmount: number;
  tolerancePts: number;
  /** `YYYY-MM-DD` (always day 1). */
  effectiveFrom: string | null;
  effectiveTo: string | null;
  basedOnId: string | null;
  createdBy: string | null;
  createdAt: string;
  /** Who sent the version for approval (`null` for drafts and versions submitted before this was tracked). */
  submittedBy: string | null;
  submittedAt: string | null;
}

/** A household person next to what they did (`HouseholdPersonRef`). */
export interface PlanPersonRefDto {
  id: string;
  displayName: string;
  initials: string;
  color: string;
}

/** `PlanApprovalsSummary`: the holders' signatures at a glance. */
export interface PlanApprovalsSummaryDto {
  approved: PlanPersonRefDto[];
  pending: PlanPersonRefDto[];
  rejected: PlanPersonRefDto[];
  total: number;
  /** The version waits for my signature (and I may approve plans on the account). */
  awaitingMe: boolean;
}

/** `GET /accounts/{a}/plans`, newest first. */
export interface PlanListItemDto extends PlanSummaryDto {
  itemCount: number;
  itemsTotal: number;
  /** Who sent the version for approval, with their name. */
  submitter: PlanPersonRefDto | null;
  /** Who created the draft, with their name (the proposer of versions submitted before `submittedBy` existed). */
  creator: PlanPersonRefDto | null;
  /** When the last holder approved, for versions that went into force (scheduled, active, archived). */
  approvedAt: string | null;
  /** When the version was rejected. */
  rejectedAt: string | null;
  approvals: PlanApprovalsSummaryDto;
}

export interface PlanTargetDto {
  categoryId: string;
  key: string;
  label: string;
  /** Color token name → `var(--mu-cat-<color>)`. */
  color: string;
  /** `null` until the draft's targets are set. */
  targetPct: number | null;
}

export interface PlanItemDto {
  id: string;
  kind: PlanItemKind;
  label: string;
  categoryId: string | null;
  instrumentId: string | null;
  platformId: string | null;
  pct: number | null;
  amount: number | null;
  /** `amount`, or `monthlyAmount × pct / 100`. */
  resolvedAmount: number;
  pacDay: number | null;
  sort: number;
}

export interface PlanApprovalDto {
  personId: string;
  displayName: string;
  initials: string;
  decision: 'pending' | 'approved' | 'rejected';
  method: string | null;
  comment: string | null;
  decidedAt: string | null;
}

/** `GET /accounts/{a}/plans/{id}` and the result of every plan command. */
export interface PlanDetailDto extends PlanSummaryDto {
  targets: PlanTargetDto[];
  targetsTotal: number;
  items: PlanItemDto[];
  itemsTotal: number;
  unallocated: number;
  /** Who sent the version for approval; not necessarily among the approvers. */
  submitter: PlanPersonRefDto | null;
  approvals: PlanApprovalDto[];
  approvedCount: number;
  adherence: { total: number; tolerancePts: number; adherencePct: number | null } | null;
}

/** Body of `PUT /accounts/{a}/plans/{id}/items` (exactly one of `pct` and `amount`). */
export interface PlanItemInput {
  id?: string;
  kind: PlanItemKind;
  label: string;
  categoryId?: string | null;
  instrumentId?: string | null;
  platformId?: string | null;
  pct?: number | null;
  amount?: number | null;
  pacDay?: number | null;
}

export interface TargetChangeDto {
  categoryId: string;
  key: string;
  label: string;
  before: number | null;
  after: number | null;
  deltaPts: number;
}

export interface ItemChangeDto {
  before: PlanItemDto;
  after: PlanItemDto;
  fields: string[];
  amountDelta: number;
}

/** `GET /accounts/{a}/plans/{id}/diff` (default: against the active version). */
export interface PlanDiffDto {
  plan: PlanSummaryDto;
  against: PlanSummaryDto | null;
  monthlyAmountBefore: number | null;
  monthlyAmountAfter: number;
  targets: TargetChangeDto[];
  added: PlanItemDto[];
  removed: PlanItemDto[];
  changed: ItemChangeDto[];
}

/* ---------------------------------------------------------------- monthly run (4.4) */

export type RunItemState = 'todo' | 'done' | 'paused' | 'skipped';

export interface RunItemDto {
  id: string;
  planItemId: string | null;
  label: string;
  /** Plan item kinds, plus `rebalance` for moves added by 4.6. */
  kind: PlanItemKind | 'rebalance';
  categoryId: string | null;
  /** Frozen when the month was opened; sells from a rebalance are negative. */
  amount: number;
  dueDay: number | null;
  state: RunItemState;
  source: 'plan' | 'manual' | 'rebalance';
  /** The transaction recorded when the item was marked done on a holding. */
  transactionId: string | null;
  /** The holding the item was recorded on. */
  holdingId: string | null;
  /** The goal credited when the item was done, when it funds exactly one. */
  goalId: string | null;
  doneAt: string | null;
  sort: number;
}

export interface RunProgressDto {
  /** Σ amounts of the items that are neither skipped nor paused. */
  planned: number;
  done: number;
  remaining: number;
  /** Σ amounts of the skipped items: plan money this month will not invest. */
  skipped: number;
  /** Σ amounts of the paused items: on hold, not planned for the month. */
  paused: number;
  /** Over `planned`, so a month can be at 100% and still not `completed`. */
  pct: number;
  itemsDone: number;
  /** Items that are neither skipped nor paused. */
  itemsTotal: number;
  /** Every item done, none skipped or paused: the one definition of a completed month (also used by Statistiche). */
  completed: boolean;
  /** The month is over (or closed) and not `completed`: "sotto il piano". */
  underPlan: boolean;
  daysLeft: number;
}

/** `GET /accounts/{a}/monthly-runs/current` (opened from the active plan on first access). */
export interface RunDto {
  id: string;
  /** `YYYY-MM`. */
  month: string;
  status: 'open' | 'closed';
  planVersionId: string;
  planName: string;
  planNumber: number;
  totalAmount: number;
  createdAt: string;
  progress: RunProgressDto;
  items: RunItemDto[];
}

/** `GET /accounts/{a}/monthly-runs`: the last 12 runs, newest first. */
export interface RunSummaryDto {
  id: string;
  month: string;
  status: 'open' | 'closed';
  planVersionId: string;
  totalAmount: number;
  progress: RunProgressDto;
}

/* ---------------------------------------------------------------- rebalance (4.6) */

export type RebalanceModeDto = 'contributions' | 'full';

export interface RebalanceRequest {
  amount: number;
  mode: RebalanceModeDto;
  /** Apply only: skip this month's plan items that are still to do. */
  replacePlanItems?: boolean;
}

export interface RebalanceCategoryDto {
  categoryId: string;
  key: string;
  label: string;
  color: string;
  current: number;
  currentPct: number;
  targetPct: number;
  targetValue: number;
  buy: number;
  sell: number;
  after: number;
  afterPct: number;
}

export interface RebalanceMoveDto {
  categoryId: string;
  label: string;
  side: 'buy' | 'sell';
  amount: number;
}

export interface RebalancePreviewDto {
  planId: string;
  mode: RebalanceModeDto;
  amount: number;
  totalBefore: number;
  totalAfter: number;
  adherenceBefore: number;
  adherenceAfter: number;
  bought: number;
  sold: number;
  categories: RebalanceCategoryDto[];
  moves: RebalanceMoveDto[];
}

export interface RebalanceAppliedDto {
  preview: RebalancePreviewDto;
  run: RunDto;
}

/* ---------------------------------------------------------------- other areas, read only */

/** The part of `GET /accounts/{a}/budget/{YYYY-MM}` the builder needs (D5). */
export interface BudgetMonthDto {
  month: string;
  expectedIncome: number;
  fixedCostsTotal: number;
  variableBudget: number;
  /** `income − fixed costs − variable budget`. */
  availableForPlan: number;
}

/** `GET /instruments` (global catalog), the fields item details use. */
export interface InstrumentDto {
  id: string;
  name: string;
  ticker: string;
  /** `etf`, `etc`, `stock`, `bond`, `crypto`… */
  kind: string;
  /** Key of the portfolio category the instrument usually goes to (`etf-core`, `crypto`…). */
  defaultCategory?: string | null;
}

/** `GET /accounts/{a}/categories`: the account's asset categories, with the role presets rely on. */
export interface AssetCategoryDto {
  id: string;
  key: string;
  label: string;
  color: string;
  sort: number;
  /** `cash`, `equity`, `bond`, `thematic`, `crypto`, `trading`, `commodity`, `real_estate`, `other`. */
  role: string;
}

/** `GET /platforms` (global catalog). */
export interface PlatformDto {
  id: string;
  slug: string;
  name: string;
  kind: string;
  initials: string;
  color: string;
}
