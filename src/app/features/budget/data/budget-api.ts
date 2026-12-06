import { httpResource } from '@angular/common/http';
import { Injectable, Signal, WritableSignal, computed, inject, signal } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import {
  BudgetCategoryDto,
  BudgetSummaryDto,
  LoanDetailDto,
  LoanDto,
  LoanScheduleDto,
  RecurringCostDto,
  RecurringCostInput,
  TaxReportDto,
} from './budget.dto';
import { currentMonthKey } from './budget-format';

/** The shared reads of the area, enabled per screen with {@link BudgetApi.use}. */
export type BudgetRead = 'budget' | 'recurring' | 'loans' | 'taxes';

/**
 * Budget, recurring costs, loans and taxes of the active account (5.1–5.6). Reads are `httpResource`s keyed on the
 * active account, shared by every screen of the area; writes go through {@link ApiClient} and reload what they touch.
 */
@Injectable({ providedIn: 'root' })
export class BudgetApi {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);

  readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));
  /** The month the budget screens show (`YYYY-MM`, today's month). */
  readonly month = currentMonthKey();
  readonly year = new Date().getFullYear();

  /** Whether the caller may change the budget, recurring costs and loans of the active account. */
  readonly canEdit = computed(() => this.session.can('budget.edit'));

  /** Which reads a screen has asked for: a resource only fetches once some screen {@link use}s it. */
  private readonly wanted: Record<BudgetRead, WritableSignal<boolean>> = {
    budget: signal(false),
    recurring: signal(false),
    loans: signal(false),
    taxes: signal(false),
  };

  private readonly budgetRes = httpResource<BudgetSummaryDto>(() => {
    const id = this.wanted.budget() ? this.accountId() : null;
    return id ? api(`/accounts/${id}/budget/${this.month}`) : undefined;
  });
  private readonly recurringRes = httpResource<RecurringCostDto[]>(() => {
    const id = this.wanted.recurring() ? this.accountId() : null;
    return id ? api(`/accounts/${id}/recurring-costs`) : undefined;
  });
  private readonly loansRes = httpResource<LoanDto[]>(() => {
    const id = this.wanted.loans() ? this.accountId() : null;
    return id ? api(`/accounts/${id}/loans`) : undefined;
  });
  private readonly taxesRes = httpResource<TaxReportDto>(() => {
    const id = this.wanted.taxes() ? this.accountId() : null;
    return id ? api(`/accounts/${id}/taxes?year=${this.year}`) : undefined;
  });

  /** Called by a screen (constructor) for the reads it shows; already loaded data is reloaded to stay fresh. */
  use(...keys: BudgetRead[]): void {
    const res = { budget: this.budgetRes, recurring: this.recurringRes, loans: this.loansRes, taxes: this.taxesRes };
    for (const key of keys) {
      if (this.wanted[key]()) res[key].reload();
      else this.wanted[key].set(true);
    }
  }

  readonly budget = computed(() => (this.budgetRes.hasValue() ? this.budgetRes.value() : null));
  readonly budgetLoading = computed(() => this.budgetRes.isLoading());
  readonly budgetError = computed(() => this.budgetRes.error() ?? null);

  readonly recurring = computed(() => (this.recurringRes.hasValue() ? this.recurringRes.value() : []));
  readonly recurringLoading = computed(() => this.recurringRes.isLoading());
  readonly recurringError = computed(() => this.recurringRes.error() ?? null);

  readonly loans = computed(() => (this.loansRes.hasValue() ? this.loansRes.value() : []));
  readonly loansLoaded = computed(() => this.loansRes.hasValue());

  readonly taxes = computed(() => (this.taxesRes.hasValue() ? this.taxesRes.value() : null));
  readonly taxesLoading = computed(() => this.taxesRes.isLoading());
  readonly taxesError = computed(() => this.taxesRes.error() ?? null);

  // ---------- writes ----------

  /** Expected income and variable budget of the shown month (later months without their own values inherit them). */
  async saveMonth(expectedIncome: number, variableBudget: number): Promise<void> {
    const id = this.requireAccount();
    await this.client.put<BudgetSummaryDto>(`/accounts/${id}/budget/${this.month}`, { expectedIncome, variableBudget });
    // A reload (not `set`) so it supersedes any reload still in flight from an earlier write.
    this.budgetRes.reload();
  }

  /** New monthly caps per category id; reloads the month summary. */
  async saveCaps(caps: ReadonlyMap<string, number>): Promise<void> {
    const id = this.requireAccount();
    try {
      for (const [categoryId, monthlyCap] of caps) {
        await this.client.patch<BudgetCategoryDto>(`/accounts/${id}/budget/categories/${categoryId}`, { monthlyCap });
      }
    } finally {
      this.budgetRes.reload();
    }
  }

  async createRecurring(input: RecurringCostInput): Promise<void> {
    const id = this.requireAccount();
    await this.client.post<RecurringCostDto>(`/accounts/${id}/recurring-costs`, input);
    this.reloadRecurring();
  }

  async updateRecurring(costId: string, input: Partial<RecurringCostInput>): Promise<void> {
    const id = this.requireAccount();
    await this.client.patch<RecurringCostDto>(`/accounts/${id}/recurring-costs/${costId}`, input);
    this.reloadRecurring();
  }

  async deleteRecurring(costId: string): Promise<void> {
    const id = this.requireAccount();
    await this.client.delete(`/accounts/${id}/recurring-costs/${costId}`);
    this.reloadRecurring();
  }

  /** Recurring costs feed the month's fixed costs: reload both. */
  private reloadRecurring(): void {
    this.recurringRes.reload();
    this.budgetRes.reload();
  }

  private requireAccount(): string {
    const id = this.accountId();
    if (!id) throw new Error('Nessun conto attivo');
    return id;
  }
}

/**
 * Detail and full schedule of one loan of the active account; call from an injection context (a component field).
 * `loanId` is `undefined` until the id is known.
 */
export function loanResources(accountId: Signal<string | null>, loanId: Signal<string | undefined>, withSchedule: Signal<boolean>) {
  const detail = httpResource<LoanDetailDto>(() => {
    const a = accountId();
    const l = loanId();
    return a && l ? api(`/accounts/${a}/loans/${l}`) : undefined;
  });
  const schedule = httpResource<LoanScheduleDto>(() => {
    const a = accountId();
    const l = loanId();
    return a && l && withSchedule() ? api(`/accounts/${a}/loans/${l}/schedule`) : undefined;
  });
  return { detail, schedule };
}
