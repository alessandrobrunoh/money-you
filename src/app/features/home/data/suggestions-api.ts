import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { PortfolioStore } from '../../../core/data/portfolio-store';
import { ApplySuggestionResponse, SuggestionDto } from './home.dto';

/** Suggestion kinds that are about the allocation (shown under the out-of-target rows on Home). */
const ALLOCATION_KINDS = new Set([
  'pause_plan_items',
  'pause_category_buys',
  'add_to_monthly_run',
  'rebalance',
  'move_contribution',
  'target_change',
]);

/**
 * Open agent suggestions for the active account (`/agent/suggestions?status=open`), with "Ignora" / "Applica".
 * Provide it in the page that uses it so it reloads on every visit.
 *
 * "Applica" records the decision on the server (it needs `agent.approve` and a recent strong authentication, so
 * callers handle `ApiError.needsStrongAuth`). For `add_to_monthly_run` the app then adds the proposed amount to the
 * current month (`POST monthly-runs/current/items`), which is what the button promises.
 */
@Injectable()
export class SuggestionsApi {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);
  private readonly portfolio = inject(PortfolioStore);

  private readonly res = httpResource<SuggestionDto[]>(() =>
    this.session.me() && this.session.can('agent.use') ? api('/agent/suggestions?status=open') : undefined,
  );

  /** Open suggestions of the active account, newest first. */
  readonly open = computed(() => {
    const id = this.session.activeAccountId();
    return (this.res.hasValue() ? this.res.value() : []).filter((s) => s.status === 'open' && s.accountId === id);
  });

  /** The newest open suggestion about the allocation, if any. */
  readonly allocation = computed(() => this.open().find((s) => ALLOCATION_KINDS.has(s.kind)) ?? null);

  /** The newest open suggestion that names a category (`payload.category` is the category key). */
  forCategory(key: string): SuggestionDto | null {
    return this.open().find((s) => s.payload['category'] === key) ?? null;
  }

  canApply(s: SuggestionDto): boolean {
    return s.accountId !== null && this.session.can('agent.approve', s.accountId);
  }

  async ignore(s: SuggestionDto): Promise<void> {
    await this.client.post(`/agent/suggestions/${s.id}/ignore`);
    this.res.reload();
  }

  async apply(s: SuggestionDto): Promise<ApplySuggestionResponse> {
    const res = await this.client.post<ApplySuggestionResponse>(`/agent/suggestions/${s.id}/apply`);
    this.res.reload();
    if (s.kind === 'add_to_monthly_run') await this.addToMonth(s);
    return res;
  }

  private async addToMonth(s: SuggestionDto): Promise<void> {
    const accountId = s.accountId;
    const amount = Number(s.payload['amount']);
    if (!accountId || !(amount > 0) || !this.session.can('plan.edit', accountId)) return;
    const key = String(s.payload['category'] ?? '');
    const category = this.portfolio.summary()?.allocation.categories.find((c) => c.key === key);
    const instrument = typeof s.payload['instrument'] === 'string' ? s.payload['instrument'] : null;
    await this.client.post(`/accounts/${accountId}/monthly-runs/current/items`, {
      label: instrument ?? category?.label ?? s.title,
      kind: category?.color === 'cash' ? 'savings' : 'investment',
      categoryId: category?.categoryId ?? null,
      amount,
    });
  }
}

/** Button label for "Applica" by suggestion kind. */
export function applyLabel(kind: string): string {
  if (kind.startsWith('pause_')) return 'Applica pausa';
  if (kind === 'add_to_monthly_run') return 'Aggiungi al piano';
  return 'Applica';
}

/** Label once applied. */
export function appliedLabel(kind: string): string {
  if (kind.startsWith('pause_')) return 'Pausa attiva';
  if (kind === 'add_to_monthly_run') return 'Aggiunto al piano';
  return 'Applicato';
}
