import { Injectable, computed, inject, resource } from '@angular/core';
import { Router } from '@angular/router';
import { ApiClient } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { HouseholdStore } from '../../../core/data/household-store';
import type { PlanDetailDto, PlanListItemDto } from '../../plans/data/plans.dto';
import { approvalTitle } from './accounts.config';
import type { ApprovalDto } from './accounts.dto';

/** Something on one of my accounts that waits for my signature. */
export interface PendingApproval {
  readonly id: string;
  readonly kind: 'plan' | 'request';
  readonly accountId: string;
  readonly accountName: string;
  /** "Papà ti chiede di approvare «Famiglia 2027»". */
  readonly title: string;
  /** "Conto Cointestato · piano dal 1 gen". */
  readonly detail: string;
  /** Where to decide; open it with `PendingApprovals.open()`, which switches to the account first. */
  readonly link: string;
  readonly queryParams?: Record<string, string>;
}

/**
 * What waits for my signature on any of my accounts (PL12: a co-owner had to find "Papà ti chiede di approvare"
 * inside the Piani tab of the right account). Two sources:
 * - plan versions in `pending_approval` where my decision is still pending (`GET /accounts/{a}/plans` + detail);
 * - multi-signature requests on grants, shares and closing (`GET /approvals?scope=mine`).
 *
 * Reuse it for a Home banner, a badge or a menu row: `items()`, `count()`, then `open(item)`. The profile menu shows
 * it as "Da approvare". It loads once per session and person; call `reload()` after deciding.
 */
@Injectable({ providedIn: 'root' })
export class PendingApprovals {
  private readonly client = inject(ApiClient);
  private readonly session = inject(SessionService);
  private readonly household = inject(HouseholdStore);
  private readonly router = inject(Router);

  /** Accounts where I can sign plans, with my person id; `undefined` while signed out. */
  private readonly params = computed(() => {
    const personId = this.session.me()?.person.id;
    if (!personId) return undefined;
    const accounts = this.household
      .accountRows()
      .filter((a) => a.status !== 'closed' && a.permissions.includes('plan.approve'))
      .map((a) => ({ id: a.id, name: a.name }));
    return { personId, accounts };
  });

  private readonly res = resource({
    params: () => this.params(),
    loader: async ({ params }) => {
      const [plans, requests] = await Promise.all([
        Promise.all(params.accounts.map((a) => this.pendingPlans(a, params.personId).catch(() => []))),
        this.client.get<ApprovalDto[]>('/approvals?scope=mine').catch(() => [] as ApprovalDto[]),
      ]);
      return [...plans.flat(), ...requests.filter((r) => r.status === 'pending').map(toRequestItem)];
    },
  });

  readonly items = computed<readonly PendingApproval[]>(() => (this.res.hasValue() ? this.res.value() : []));
  readonly count = computed(() => this.items().length);
  readonly loading = computed(() => this.res.isLoading());

  reload(): void {
    this.res.reload();
  }

  /** Switch to the item's account when needed, then open the screen where it is decided. */
  async open(item: PendingApproval): Promise<void> {
    if (this.session.activeAccountId() !== item.accountId) await this.session.switchAccount(item.accountId);
    await this.router.navigate([item.link], { queryParams: item.queryParams });
  }

  private async pendingPlans(account: { id: string; name: string }, me: string): Promise<PendingApproval[]> {
    const list = await this.client.get<PlanListItemDto[]>(`/accounts/${account.id}/plans`);
    const pending = list.filter((p) => p.status === 'pending_approval');
    const details = await Promise.all(
      pending.map((p) => this.client.get<PlanDetailDto>(`/accounts/${account.id}/plans/${p.id}`)),
    );
    return details
      .filter((d) => d.approvals.some((a) => a.personId === me && a.decision === 'pending'))
      .map((d) => {
        const author = d.approvals.find((a) => a.personId === d.submittedBy)?.displayName;
        return {
          id: `plan:${d.id}`,
          kind: 'plan' as const,
          accountId: account.id,
          accountName: account.name,
          title: author ? `${author} ti chiede di approvare «${d.name}»` : `Approva il piano «${d.name}»`,
          detail: `Piano del conto ${account.name}`,
          link: '/plans/approve',
          queryParams: { id: d.id },
        };
      });
  }
}

function toRequestItem(r: ApprovalDto): PendingApproval {
  const who = r.requestedBy?.displayName;
  return {
    id: `request:${r.id}`,
    kind: 'request',
    accountId: r.accountId,
    accountName: r.accountName,
    title: who ? `${approvalTitle(r.action)} · la chiede ${who}` : approvalTitle(r.action),
    detail: `Conto ${r.accountName} · ${r.approvals} su ${r.minApprovals} firme`,
    link: `/accounts/${r.accountId}/members`,
  };
}
