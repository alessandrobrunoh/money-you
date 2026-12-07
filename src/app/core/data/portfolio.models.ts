/** Portfolio API types (`/accounts/{id}/portfolio`, `/holdings`, `/portfolio/history`), shared across features. */

export interface CategoryAllocationDto {
  categoryId: string;
  key: string;
  label: string;
  /** Color token chosen by the user; `categoryColor()` in `category-colors.ts` turns it into CSS. */
  color: string;
  value: number;
  weightPct: number;
  targetPct: number | null;
  deviationPts: number | null;
  offTarget: boolean;
}

export interface PortfolioSummaryDto {
  total: number;
  costBasis: number;
  unrealizedGain: number;
  unrealizedGainPct: number;
  dayChange: number;
  dayChangePct: number;
  adherencePct: number | null;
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

export interface HistoryDto {
  range: string;
  points: HistoryPointDto[];
  startValue: number;
  endValue: number;
  change: number;
  changePct: number;
  gain: number;
  returnPct: number;
}

export interface HoldingDto {
  id: string;
  name: string;
  kind: 'security' | 'cash' | 'deposit' | 'manual';
  location: string;
  categoryId: string;
  category: { id: string; key: string; label: string; color: string } | null;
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
