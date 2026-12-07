/** Portfolio API types (`/accounts/{id}/portfolio`, `/holdings`, `/portfolio/history`), shared across features. */

import { CategoryRole } from './category-roles';

export interface CategoryAllocationDto {
  categoryId: string;
  key: string;
  label: string;
  /** Color token chosen by the user; `categoryColor()` in `category-colors.ts` turns it into CSS. */
  color: string;
  /** What the category holds; rules (risk, emergency fund) read this, never the key. */
  role: CategoryRole;
  value: number;
  weightPct: number;
  targetPct: number | null;
  /** `weightPct − targetPct` on the shown values (one decimal): show it as it is. */
  deviationPts: number | null;
  offTarget: boolean;
}

/**
 * Performance over a period, one definition for every screen (`domain/performance.rs`). `change` includes the money
 * paid in; `gain` is market movement only (`change − contributions`). Percentages are of `startValue`.
 */
export interface PortfolioPeriodDto {
  startDay: string;
  endDay: string;
  startValue: number;
  endValue: number;
  change: number;
  changePct: number;
  contributions: number;
  gain: number;
  returnPct: number;
}

export interface PortfolioSummaryDto {
  total: number;
  costBasis: number;
  unrealizedGain: number;
  unrealizedGainPct: number;
  dayChange: number;
  dayChangePct: number;
  /** Plan adherence with one decimal (94,2): show it as it is, never rounded to an integer. */
  adherencePct: number | null;
  /** This calendar month: from the previous month's closing snapshot to now. `null` before the first month closed. */
  month: PortfolioPeriodDto | null;
  /** Money paid in so far (cost of securities, balances, deposits, manual values). */
  netContributions: number;
  activePlan: { id: string; number: number; name: string; tolerancePts?: number } | null;
  allocation: {
    total: number;
    tolerancePts: number;
    adherencePct: number | null;
    categories: CategoryAllocationDto[];
  };
  platforms: { platformId: string | null; name: string; value: number; weightPct: number; holdings: number }[];
  counts: { holdings: number; platforms: number; connections: number; categoriesOffTarget: number };
  pricesAsOf: string | null;
}

export interface HistoryPointDto {
  day: string;
  totalValue: number;
  netContributions: number;
  live: boolean;
}

/** `GET /portfolio/history?range=…`: a rolling window (`1m` = today − 1 month), unlike the summary's `month`. */
export interface HistoryDto {
  range: string;
  points: HistoryPointDto[];
  startValue: number;
  endValue: number;
  change: number;
  changePct: number;
  /** Net money paid in over the range. */
  contributions: number;
  gain: number;
  returnPct: number;
}

export interface HoldingDto {
  id: string;
  name: string;
  kind: 'security' | 'cash' | 'deposit' | 'manual';
  location: string;
  categoryId: string;
  category: { id: string; key: string; label: string; color: string; role: CategoryRole } | null;
  platform: { id: string; slug: string; name: string; kind: string; initials: string; color: string } | null;
  connectionId: string | null;
  instrument: { id: string; name: string; ticker: string; isin: string | null; kind: string } | null;
  quantity: number | null;
  avgPrice: number | null;
  price: number | null;
  changePctDay: number | null;
  priceAsOf: string | null;
  value: number;
  cost: number | null;
  gain: number | null;
  gainPct: number | null;
  weightPct: number;
  balance: number | null;
  manualValue: number | null;
  interestRate: number | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
