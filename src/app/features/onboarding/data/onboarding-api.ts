import { Injectable, inject } from '@angular/core';
import { ApiClient } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { PlanCategory, PlanLine, planMonthlyTotal } from './onboarding-plan';
import { ConnectionDto, DataSource, PlatformDto } from './onboarding-sources';

interface CategoryDto {
  id: string;
  key: string;
  /** `cash | equity | bond | thematic | crypto | trading | commodity | real_estate | other`. */
  role?: string;
}

interface PlanSummaryDto {
  id: string;
  status: string;
}

/** Plan item kind and default asset-category key (see `domain/setup.rs`) for each recognised category. */
/**
 * The category is found by its role first (the user may have renamed or recreated it), then by the default key.
 */
const ITEM_FOR: Record<PlanCategory, { kind: string; role: string | null; categoryKey: string | null }> = {
  budget: { kind: 'spending', role: null, categoryKey: null },
  savings: { kind: 'savings', role: 'cash', categoryKey: 'liquidita' },
  etf: { kind: 'investment', role: 'equity', categoryKey: 'etf-core' },
  thematic: { kind: 'investment', role: 'thematic', categoryKey: 'tematici' },
  crypto: { kind: 'investment', role: 'crypto', categoryKey: 'crypto' },
  other: { kind: 'trading', role: 'trading', categoryKey: 'trading' },
};

/** The draft created by this onboarding, so going back and pressing "Continua" again updates it. */
const DRAFT_KEY = 'mu.onboarding-plan';

export interface SetupResult {
  /** Whether the month budget and the draft plan were saved; `false` when the list has no euro amounts. */
  saved: boolean;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Post-registration setup (1.2, 1.3) on the active account: the pasted list becomes this month's budget
 * (`PUT /budget/{month}`: income = the monthly total, variable budget = the spending lines) and a draft plan whose
 * items are the lines (`POST /plans` + `PUT /plans/{id}/items`); chosen platforms become connections.
 */
@Injectable({ providedIn: 'root' })
export class OnboardingApi {
  private readonly client = inject(ApiClient);
  private readonly session = inject(SessionService);

  async saveSetup(lines: readonly PlanLine[]): Promise<SetupResult> {
    const accountId = this.session.activeAccountId();
    if (!accountId) return { saved: false };
    const monthly = planMonthlyTotal(lines);
    if (monthly === null) return { saved: false };

    if (this.session.can('budget.edit', accountId)) {
      const spending = lines.reduce((a, l) => a + (l.category === 'budget' ? (l.amount ?? 0) : 0), 0);
      await this.client.put(`/accounts/${accountId}/budget/${currentMonth()}`, {
        expectedIncome: round2(monthly),
        variableBudget: round2(spending),
      });
    }

    if (this.session.can('plan.edit', accountId)) {
      const categories = await this.client.get<CategoryDto[]>(`/accounts/${accountId}/categories`);
      const categoryId = ({ role, categoryKey }: { role: string | null; categoryKey: string | null }) =>
        (role && categories.find((c) => c.role === role)?.id) || categories.find((c) => c.key === categoryKey)?.id || null;
      const planId = await this.draftPlan(accountId, monthly);
      const items = lines
        .filter((l) => (l.amount ?? 0) > 0 || ((l.percent ?? 0) > 0 && (l.percent ?? 0) <= 100))
        .map((l) => ({
          kind: ITEM_FOR[l.category].kind,
          label: l.name.slice(0, 120),
          categoryId: categoryId(ITEM_FOR[l.category]),
          ...((l.amount ?? 0) > 0 ? { amount: round2(l.amount!) } : { pct: l.percent }),
        }));
      await this.client.put(`/accounts/${accountId}/plans/${planId}/items`, { items });
    }
    return { saved: true };
  }

  /** The onboarding draft: reuse the one created earlier in this session if it is still a draft. */
  private async draftPlan(accountId: string, monthly: number): Promise<string> {
    const known = this.readDraft(accountId);
    if (known) {
      try {
        const plan = await this.client.patch<PlanSummaryDto>(`/accounts/${accountId}/plans/${known}`, {
          monthlyAmount: monthly,
        });
        if (plan.status === 'draft') return plan.id;
      } catch {
        // Gone or no longer a draft: create a new one.
      }
    }
    const plan = await this.client.post<PlanSummaryDto>(`/accounts/${accountId}/plans`, {
      name: 'Il mio piano',
      note: "Creato dalla lista incollata durante l'iscrizione.",
      monthlyAmount: monthly,
    });
    this.writeDraft(accountId, plan.id);
    return plan.id;
  }

  platforms(): Promise<PlatformDto[]> {
    return this.client.get<PlatformDto[]>('/platforms');
  }

  connections(accountId: string): Promise<ConnectionDto[]> {
    return this.client.get<ConnectionDto[]>(`/accounts/${accountId}/connections`);
  }

  connect(accountId: string, source: DataSource): Promise<ConnectionDto> {
    return this.client.post<ConnectionDto>(`/accounts/${accountId}/connections`, {
      platformId: source.id,
      method: source.apiMethod,
    });
  }

  disconnect(accountId: string, connectionId: string): Promise<void> {
    return this.client.delete(`/accounts/${accountId}/connections/${connectionId}`);
  }

  private readDraft(accountId: string): string | null {
    try {
      return sessionStorage.getItem(`${DRAFT_KEY}.${accountId}`);
    } catch {
      return null;
    }
  }

  private writeDraft(accountId: string, planId: string): void {
    try {
      sessionStorage.setItem(`${DRAFT_KEY}.${accountId}`, planId);
    } catch {
      // ignore
    }
  }
}
