import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { api } from '../api/api-client';
import { SessionService } from '../auth/session';
import { AssetCategory, CategoryId } from '../models/finance';
import { categoryColor } from './category-colors';
import { HistoryDto, HoldingDto, PortfolioSummaryDto } from './portfolio.models';

/**
 * Portfolio of the active account from the API (`/accounts/{id}/portfolio`, `/holdings`, `/portfolio/history`).
 * Shared by Home, allocation detail, stats, plans, targets and rebalance screens. Everything is computed by the
 * server from holdings (D4); this store only reshapes it. It reloads when the active account changes.
 */
@Injectable({ providedIn: 'root' })
export class PortfolioStore {
  private readonly session = inject(SessionService);
  private readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));

  private readonly summaryRes = httpResource<PortfolioSummaryDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/portfolio`) : undefined;
  });
  private readonly holdingsRes = httpResource<HoldingDto[]>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/holdings`) : undefined;
  });
  private readonly historyRes = httpResource<HistoryDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/portfolio/history?range=1y`) : undefined;
  });

  readonly loading = computed(() => this.summaryRes.isLoading());
  readonly error = computed(() => this.summaryRes.error() ?? null);

  /** Raw API data, for screens that need more than the shared shapes. */
  readonly summary = computed(() => (this.summaryRes.hasValue() ? this.summaryRes.value() : null));
  readonly holdings = computed(() => (this.holdingsRes.hasValue() ? this.holdingsRes.value() : []));
  readonly historyData = computed(() => (this.historyRes.hasValue() ? this.historyRes.value() : null));

  readonly totalValue = computed(() => this.summary()?.total ?? 0);

  /** Change over the last ~30 days, from the history series. */
  readonly monthDelta = computed(() => {
    const points = this.historyData()?.points ?? [];
    if (points.length < 2) return 0;
    const last = points[points.length - 1];
    const cutoff = new Date(last.day);
    cutoff.setDate(cutoff.getDate() - 30);
    const base = [...points].reverse().find((p) => new Date(p.day) <= cutoff) ?? points[0];
    return Math.round((last.totalValue - base.totalValue) * 100) / 100;
  });

  /** Plan adherence score 0–100 ("94 aderenza"); 0 when there is no active plan. */
  readonly adherence = computed(() => this.summary()?.adherencePct ?? 0);
  /** Same as `adherence`, but `null` when there is no active plan, so screens can show "—" instead of 0. */
  readonly adherenceScore = computed(() => this.summary()?.adherencePct ?? null);

  readonly categories = computed<AssetCategory[]>(() => {
    const counts = new Map<string, number>();
    for (const h of this.holdings()) counts.set(h.categoryId, (counts.get(h.categoryId) ?? 0) + 1);
    return (this.summary()?.allocation.categories ?? []).map((c) => ({
      id: c.key,
      categoryId: c.categoryId,
      label: c.label,
      color: categoryColor(c.color),
      value: c.value,
      actualPct: c.weightPct,
      targetPct: c.targetPct ?? 0,
      positions: counts.get(c.categoryId) ?? 0,
    }));
  });

  /** Net worth at the end of each of the last 12 months (hero sparkline on Home). */
  readonly history = computed<number[]>(() => {
    const byMonth = new Map<string, number>();
    for (const p of this.historyData()?.points ?? []) byMonth.set(p.day.slice(0, 7), p.totalValue);
    return [...byMonth.values()].slice(-12);
  });

  category(id: CategoryId | string): AssetCategory | undefined {
    return this.categories().find((c) => c.id === id);
  }

  /** Categories whose drift from target reaches the plan tolerance (±2 pt by default). */
  readonly outOfTarget = computed(() => {
    const flagged = new Set(
      (this.summary()?.allocation.categories ?? []).filter((c) => c.offTarget).map((c) => c.key as string),
    );
    return this.categories().filter((c) => flagged.has(c.id));
  });

  reload(): void {
    this.summaryRes.reload();
    this.holdingsRes.reload();
    this.historyRes.reload();
  }
}
