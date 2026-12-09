/**
 * Risk API types (`backend/crates/api/src/routes/risk`): the account's risk rules and the report of 2.4 Rischio.
 * Percentages are points (5 = 5%), amounts EUR.
 */
import { CategoryRole } from '../../../core/data/category-roles';

export interface RiskRoleLimitDto {
  role: CategoryRole;
  label: string;
  /** `null` = no limit. */
  maxPct: number | null;
  defaultMaxPct: number | null;
}

/** `GET /accounts/{a}/risk/rules`. */
export interface RiskRulesDto {
  /** No rules saved: the recommended ones apply. */
  isDefault: boolean;
  /** Months of expenses the emergency fund should cover (also the emergency-fund goal's target). */
  emergencyFundMonths: number;
  maxSingleHoldingPct: number | null;
  profileMin: number;
  profileMax: number;
  /** Every role, in picker order. */
  roleLimits: RiskRoleLimitDto[];
  defaults: { emergencyFundMonths: number; maxSingleHoldingPct: number | null; profileMin: number; profileMax: number };
  updatedAt: string | null;
  updatedBy: { id: string; displayName: string; initials: string; color: string } | null;
  /** `account.manage` on a writable account. */
  canEdit: boolean;
}

/** Body of `PUT /accounts/{a}/risk/rules` (a role left out has no limit). */
export interface PutRiskRulesBody {
  emergencyFundMonths: number;
  maxSingleHoldingPct: number | null;
  profileMin: number;
  profileMax: number;
  roleLimits: { role: CategoryRole; maxPct: number | null }[];
}

export interface RiskScoreDto {
  value: number;
  max: number;
  profileMin: number;
  profileMax: number;
  position: 'below' | 'within' | 'above';
  /** Label of the category that adds most to the score. */
  topCategory: string | null;
}

export interface RiskExposureDto {
  role: CategoryRole;
  label: string;
  value: number;
  /** One decimal. */
  pct: number;
  maxPct: number | null;
}

/** The emergency fund, one definition for Rischio and Obiettivi. */
export interface RiskEmergencyDto {
  months: number;
  /** Average fixed costs + variable budget; `null` without a budget. */
  monthlyExpenses: number | null;
  target: number | null;
  covered: number;
  coveredMonths: number | null;
  /** `goal`: the emergency-fund goal's saved amount; `cash`: the account's liquidity. */
  source: 'goal' | 'cash';
  goalId: string | null;
  goalName: string | null;
  ok: boolean | null;
}

export interface RiskRuleCheckDto {
  /** `emergency_fund`, `single_holding`, `role:<role>`. */
  id: string;
  kind: 'min' | 'max';
  unit: 'months' | 'pct';
  label: string;
  current: number | null;
  limit: number;
  ok: boolean | null;
  role: CategoryRole | null;
  categoryKey: string | null;
  holdingName: string | null;
  goalId: string | null;
}

/** `GET /accounts/{a}/risk`. */
export interface RiskReportDto {
  rules: RiskRulesDto;
  total: number;
  score: RiskScoreDto;
  exposure: RiskExposureDto[];
  emergency: RiskEmergencyDto;
  checks: RiskRuleCheckDto[];
}
