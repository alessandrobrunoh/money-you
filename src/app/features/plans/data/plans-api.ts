import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { ApiError } from '../../../core/api/api-error';
import { SessionService } from '../../../core/auth/session';
import {
  AssetCategoryDto,
  BudgetMonthDto,
  InstrumentDto,
  PlanDetailDto,
  PlanDiffDto,
  PlanItemInput,
  PlanListItemDto,
  PlatformDto,
  RebalanceAppliedDto,
  RebalancePreviewDto,
  RebalanceRequest,
  RunDto,
  RunItemState,
  RunSummaryDto,
} from './plans.dto';

/*
 * Reactive reads. Call these from a component field initializer (injection context): each one follows the active
 * account and refetches when it changes. Ids passed as functions may return `null`/`undefined` to skip the request.
 */

function accountId() {
  const session = inject(SessionService);
  return computed(() => (session.me() ? session.activeAccountId() : null));
}

/** All plan versions of the active account, newest first. */
export function plansResource() {
  const account = accountId();
  return httpResource<PlanListItemDto[]>(() => {
    const a = account();
    return a ? api(`/accounts/${a}/plans`) : undefined;
  });
}

/** One plan version with targets, items and approvals. */
export function planDetailResource(planId: () => string | null | undefined) {
  const account = accountId();
  return httpResource<PlanDetailDto>(() => {
    const a = account();
    const id = planId();
    return a && id ? api(`/accounts/${a}/plans/${id}`) : undefined;
  });
}

/**
 * Changes of a version against another one: the active one by default, or `against()` when given (the version
 * history compares each version with the one before it).
 */
export function planDiffResource(
  planId: () => string | null | undefined,
  against?: () => string | null | undefined,
) {
  const account = accountId();
  return httpResource<PlanDiffDto>(() => {
    const a = account();
    const id = planId();
    if (!a || !id) return undefined;
    if (!against) return api(`/accounts/${a}/plans/${id}/diff`);
    const other = against();
    return other ? api(`/accounts/${a}/plans/${id}/diff?against=${other}`) : undefined;
  });
}

/** This month's run of the active plan (the server opens it on first access; 409 without an active plan). */
export function currentRunResource() {
  const account = accountId();
  return httpResource<RunDto>(() => {
    const a = account();
    return a ? api(`/accounts/${a}/monthly-runs/current`) : undefined;
  });
}

/** The last 12 monthly runs, newest first. */
export function runHistoryResource() {
  const account = accountId();
  return httpResource<RunSummaryDto[]>(() => {
    const a = account();
    return a ? api(`/accounts/${a}/monthly-runs`) : undefined;
  });
}

/** Rebalance preview for `request()` (POST, but read-only). */
export function rebalancePreviewResource(request: () => RebalanceRequest | null) {
  const account = accountId();
  return httpResource<RebalancePreviewDto>(() => {
    const a = account();
    const body = request();
    return a && body ? { url: api(`/accounts/${a}/rebalance/preview`), method: 'POST', body } : undefined;
  });
}

/** Budget of a month (`YYYY-MM`): the builder reads `availableForPlan` from it (D5). */
export function budgetMonthResource(month: () => string) {
  const account = accountId();
  return httpResource<BudgetMonthDto>(() => {
    const a = account();
    return a ? api(`/accounts/${a}/budget/${month()}`) : undefined;
  });
}

/** Platform catalog, for platform names in item details. */
export function platformsResource() {
  return httpResource<PlatformDto[]>(() => api('/platforms'));
}

/** Instrument catalog (first 100 by name, the server maximum), for tickers in item details. */
export function instrumentsResource() {
  return httpResource<InstrumentDto[]>(() => api('/instruments?limit=100'));
}

/** Instruments matching `query()` (name, ticker or ISIN); nothing is fetched under two characters. */
export function instrumentSearchResource(query: () => string) {
  return httpResource<InstrumentDto[]>(() => {
    const q = query().trim();
    return q.length >= 2 ? api(`/instruments?q=${encodeURIComponent(q)}&limit=8`) : undefined;
  });
}

/** Asset categories of the active account, with their role. */
export function categoriesResource() {
  const account = accountId();
  return httpResource<AssetCategoryDto[]>(() => {
    const a = account();
    return a ? api(`/accounts/${a}/categories`) : undefined;
  });
}

/** Plan and monthly-run commands. Every method throws {@link ApiError}. */
@Injectable({ providedIn: 'root' })
export class PlansApi {
  private readonly client = inject(ApiClient);

  createDraft(
    accountId: string,
    body: { basedOnId?: string | null; name?: string; monthlyAmount?: number; tolerancePts?: number; effectiveFrom?: string | null },
  ): Promise<PlanDetailDto> {
    return this.client.post<PlanDetailDto>(`/accounts/${accountId}/plans`, body);
  }

  /** Draft changes; the items must still fit a new `monthlyAmount`. */
  updateDraft(accountId: string, planId: string, body: { name?: string; monthlyAmount?: number }): Promise<PlanDetailDto> {
    return this.client.patch<PlanDetailDto>(`/accounts/${accountId}/plans/${planId}`, body);
  }

  /** A new asset category (a preset that needs bonds on an account without a bond category). */
  createCategory(
    accountId: string,
    body: { key: string; label: string; color: string; role: string },
  ): Promise<AssetCategoryDto> {
    return this.client.post<AssetCategoryDto>(`/accounts/${accountId}/categories`, body);
  }

  putItems(accountId: string, planId: string, items: PlanItemInput[]): Promise<PlanDetailDto> {
    return this.client.put<PlanDetailDto>(`/accounts/${accountId}/plans/${planId}/items`, { items });
  }

  putTargets(accountId: string, planId: string, targets: { categoryId: string; targetPct: number }[]): Promise<PlanDetailDto> {
    return this.client.put<PlanDetailDto>(`/accounts/${accountId}/plans/${planId}/targets`, { targets });
  }

  /** Deletes a draft (only drafts can be deleted). */
  removeDraft(accountId: string, planId: string): Promise<void> {
    return this.client.delete(`/accounts/${accountId}/plans/${planId}`);
  }

  /** Needs strong auth. Single holder → in force at once; otherwise `pending_approval`. */
  submit(accountId: string, planId: string): Promise<PlanDetailDto> {
    return this.client.post<PlanDetailDto>(`/accounts/${accountId}/plans/${planId}/submit`);
  }

  /** Needs strong auth. The last signature puts the version in force (`active` or `scheduled`). */
  approve(accountId: string, planId: string, comment?: string): Promise<PlanDetailDto> {
    return this.client.post<PlanDetailDto>(`/accounts/${accountId}/plans/${planId}/approve`, comment ? { comment } : {});
  }

  /** Needs strong auth. */
  reject(accountId: string, planId: string, comment?: string): Promise<PlanDetailDto> {
    return this.client.post<PlanDetailDto>(`/accounts/${accountId}/plans/${planId}/reject`, comment ? { comment } : {});
  }

  /** The submitter takes a pending version back. */
  withdraw(accountId: string, planId: string): Promise<PlanDetailDto> {
    return this.client.post<PlanDetailDto>(`/accounts/${accountId}/plans/${planId}/withdraw`);
  }

  /**
   * Changes a run item's state. Marking it `done` with `holdingId` also records the purchase on that holding (D2)
   * and credits the goals it funds; moving it away from `done` reverses both. 409 when the instrument has no price.
   */
  setRunItemState(
    accountId: string,
    runId: string,
    itemId: string,
    state: RunItemState,
    holdingId?: string | null,
  ): Promise<RunDto> {
    const body = holdingId ? { state, holdingId } : { state };
    return this.client.patch<RunDto>(`/accounts/${accountId}/monthly-runs/${runId}/items/${itemId}`, body);
  }

  /** "Salta il resto del mese": every item not done (`todo`, `paused`) becomes `skipped`, in one call. */
  skipRemaining(accountId: string, runId: string): Promise<RunDto> {
    return this.client.post<RunDto>(`/accounts/${accountId}/monthly-runs/${runId}/skip-remaining`, {});
  }

  /** Adds the moves as `rebalance` items to this month's run (the app never trades). */
  applyRebalance(accountId: string, request: RebalanceRequest): Promise<RebalanceAppliedDto> {
    return this.client.post<RebalanceAppliedDto>(`/accounts/${accountId}/rebalance/apply`, request);
  }
}

/** The 409 a run item answers when it should record a purchase but the instrument has no price. */
export function isNoPrice(err: unknown): boolean {
  const e = err ? ApiError.from(err) : null;
  return e?.status === 409 && /non c'è un prezzo/i.test(e.message);
}

/** The 409 the monthly run and rebalance endpoints return when the account has no active plan. */
export function isNoActivePlan(err: unknown): boolean {
  const e = err ? ApiError.from(err) : null;
  return e?.status === 409 && /non ha un piano attivo/i.test(e.message);
}
