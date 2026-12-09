/**
 * JSON shapes of the goals API (`backend/crates/api/src/routes/goals/mod.rs`, projection from
 * `domain/projection.rs`). Amounts are EUR numbers, months are `YYYY-MM-01`, timestamps ISO strings.
 */

export type GoalStatusDto = 'reached' | 'on_track' | 'late' | 'long_term' | 'no_deadline' | 'unfunded';
export type GoalKindDto = 'standard' | 'emergency_fund' | 'retirement';
export type HoldingPolicyDto = 'liquid' | 'balanced' | 'growth';

export interface FundingDto {
  id: string;
  planItemId: string | null;
  label: string;
  monthlyAmount: number;
  /** Monthly amount of the plan item the source draws from (`null` for labelled amounts): "100 di 440 €/mese". */
  itemAmount: number | null;
}

export interface ProjectionDto {
  monthlyFunding: number;
  expectedReturnPct: number;
  progressPct: number;
  missing: number;
  /** Months from the current month to the target; `null` = never (within 100 years). */
  monthsToTarget: number | null;
  projectedCompletion: string | null;
  monthsToDeadline: number | null;
  onTrack: boolean | null;
  monthsLate: number | null;
  requiredMonthly: number | null;
  shortHorizon: boolean;
  status: GoalStatusDto;
}

export interface GoalDto {
  id: string;
  accountId: string;
  name: string;
  icon: string;
  color: string;
  kind: GoalKindDto;
  /** For an emergency fund: months of expenses (Rischio's rule) × the budget's monthly expenses. */
  targetAmount: number;
  /** `emergency_rule`: the target follows the risk rule and cannot be edited on the goal. */
  targetSource: 'manual' | 'emergency_rule';
  targetMonths: number | null;
  deadline: string | null;
  holdingPolicy: HoldingPolicyDto;
  expectedReturnPct: number;
  savedAmount: number;
  achievedAt: string | null;
  archivedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  funding: FundingDto[];
  projection: ProjectionDto;
}

export interface CoherenceWarningDto {
  /**
   * `no_active_plan`, `funding_exceeds_plan`, `funding_exceeds_item`, `source_not_in_active_plan`,
   * `saved_exceeds_wealth` (the account's goals have put aside more than its patrimonio).
   */
  code: string;
  message: string;
  planItemId: string | null;
  goalIds: string[];
  excess: number | null;
}

/** Goal funding of an account against its active plan (D6). */
export interface CoherenceDto {
  planId: string | null;
  planMonthlyAmount: number | null;
  fundingTotal: number;
  /** Plan amount not earmarked by any goal; `null` without an active plan. */
  unearmarked: number | null;
  /** Σ saved of the account's active goals ("ogni euro ha un solo obiettivo": at most the patrimonio). */
  earmarked: number;
  /** The account's patrimonio; `null` without `balance.view`. */
  wealth: number | null;
  /** Patrimonio not assigned to any goal (≥ 0); `null` without `balance.view`. */
  freeWealth: number | null;
  warnings: CoherenceWarningDto[];
}

export interface GoalSummaryDto {
  totalSaved: number;
  totalMonthly: number;
  onTrack: number;
  total: number;
}

/** `GET /goals`. */
export interface HouseholdGoalsDto {
  accounts: { accountId: string; accountName: string; goals: GoalDto[]; coherence: CoherenceDto }[];
  summary: GoalSummaryDto;
}

/** `GET|PATCH /accounts/{a}/goals/{id}`, `POST .../archive`, `PUT .../funding`, `POST /accounts/{a}/goals`. */
export interface GoalDetailDto extends GoalDto {
  coherence: CoherenceDto;
}

export interface ContributionDto {
  id: string;
  day: string;
  amount: number;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** `POST .../contributions`. */
export interface ContributionResultDto {
  contribution: ContributionDto;
  goal: GoalDto;
}

export interface CreateGoalBody {
  name: string;
  icon?: string;
  color?: string;
  kind?: GoalKindDto;
  targetAmount: number;
  /** `YYYY-MM`. */
  deadline?: string | null;
  holdingPolicy?: HoldingPolicyDto;
  expectedReturnPct?: number;
  savedAmount?: number;
  /** Funding saved with the goal, atomically: a 422 (`exceeds_item`, `params.free`) creates nothing. */
  funding?: FundingInput[];
}

export type UpdateGoalBody = Partial<Omit<CreateGoalBody, 'savedAmount' | 'funding'>>;

export interface FundingInput {
  planItemId?: string | null;
  label?: string;
  monthlyAmount: number;
}

/** The plan item fields 6.2 needs from `GET /accounts/{a}/plans/{id}` (the funding chips). */
export interface PlanItemDto {
  id: string;
  kind: string;
  label: string;
  resolvedAmount: number;
  sort: number;
}

export interface PlanDetailDto {
  id: string;
  name: string;
  status: string;
  monthlyAmount: number;
  items: PlanItemDto[];
}

/** Body of a 202 Accepted: the change became an approval request other holders must sign. */
export interface ApprovalRequestDto {
  id: string;
  action: string;
  minApprovals: number;
  approvals: number;
  status: string;
}

export function isApprovalRequest(body: unknown): body is ApprovalRequestDto {
  return !!body && typeof body === 'object' && 'action' in body && 'minApprovals' in body;
}
