import { HttpResourceRef, httpResource } from '@angular/common/http';
import { Injectable, ResourceRef, inject, resource } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { AccountDto } from '../../../core/api/models';
import { HistoryDto, PortfolioSummaryDto } from '../../../core/data/portfolio.models';
import {
  AccountGoalsDto,
  ApprovalDto,
  ApprovalScope,
  ChildPolicyDto,
  ChildPolicyInput,
  CreatedInvitation,
  FamilyGoalsDto,
  GrantPatch,
  InvitationDto,
  InvitationPreviewDto,
  MemberDto,
  NewAccountRequest,
  NewInvitation,
  NewPersonRequest,
  SharesResponse,
  TransactionPage,
} from './accounts.dto';

/** A write that either took effect or became an approval request the other holders must sign (HTTP 202). */
export type Outcome<T> = { applied: true; value: T } | { applied: false; approval: ApprovalDto };

/** Per-account extras for the family view (8.2): ownership shares and the history since 1 January. */
export interface FamilyAccountExtras {
  accountId: string;
  shares: SharesResponse | null;
  history: HistoryDto | null;
}

type Id = () => string | null | undefined;

/**
 * Reads and writes for the accounts & family screens (8.1–8.6), on `/household`, `/accounts/**`, `/goals` and the
 * portfolio summary/history. The `*Resource` factories create `httpResource`s and must be called in an injection
 * context (a component field initializer).
 */
@Injectable({ providedIn: 'root' })
export class AccountsApi {
  private readonly client = inject(ApiClient);

  // ---------- reads ----------

  membersResource(accountId: Id): HttpResourceRef<MemberDto[] | undefined> {
    return httpResource<MemberDto[]>(() => url(accountId(), '/members'));
  }

  sharesResource(accountId: Id): HttpResourceRef<SharesResponse | undefined> {
    return httpResource<SharesResponse>(() => url(accountId(), '/shares'));
  }

  invitationsResource(accountId: Id): HttpResourceRef<InvitationDto[] | undefined> {
    return httpResource<InvitationDto[]>(() => url(accountId(), '/invitations'));
  }

  /** Public preview of an invitation link (no token needed; see `authInterceptor`). */
  invitationPreviewResource(token: Id): HttpResourceRef<InvitationPreviewDto | undefined> {
    return httpResource<InvitationPreviewDto>(() => {
      const t = token();
      return t ? api(`/invitations/${encodeURIComponent(t)}`) : undefined;
    });
  }

  childPolicyResource(accountId: Id): HttpResourceRef<ChildPolicyDto | undefined> {
    return httpResource<ChildPolicyDto>(() => url(accountId(), '/child-policy'));
  }

  accountGoalsResource(accountId: Id): HttpResourceRef<AccountGoalsDto | undefined> {
    return httpResource<AccountGoalsDto>(() => url(accountId(), '/goals'));
  }

  portfolioResource(accountId: Id): HttpResourceRef<PortfolioSummaryDto | undefined> {
    return httpResource<PortfolioSummaryDto>(() => url(accountId(), '/portfolio'));
  }

  /** History since 1 January (`range=ytd`): `gain` is the market gain of the year, contributions excluded. */
  historyResource(accountId: Id): HttpResourceRef<HistoryDto | undefined> {
    return httpResource<HistoryDto>(() => url(accountId(), '/portfolio/history?range=ytd'));
  }

  /** Transactions dated from `from` (`YYYY-MM-DD`) on; one page of up to 200 is plenty for a child account. */
  transactionsResource(accountId: Id, from: string): HttpResourceRef<TransactionPage | undefined> {
    return httpResource<TransactionPage>(() => url(accountId(), `/transactions?from=${from}&limit=200`));
  }

  /**
   * Pending multi-signature requests (`GET /approvals?scope=`): by default those waiting for the caller's signature;
   * `created` or `all` also return the ones the caller opened, so a requester still sees them after a reload.
   */
  approvalsResource(enabled: () => boolean, scope: ApprovalScope = 'mine'): HttpResourceRef<ApprovalDto[] | undefined> {
    return httpResource<ApprovalDto[]>(() => (enabled() ? api(`/approvals?scope=${scope}`) : undefined));
  }

  familyGoalsResource(enabled: () => boolean): HttpResourceRef<FamilyGoalsDto | undefined> {
    return httpResource<FamilyGoalsDto>(() => (enabled() ? api('/goals') : undefined));
  }

  /**
   * Shares and history of several accounts at once. A failing account (e.g. no `balance.view`) contributes nulls
   * instead of failing the whole set.
   */
  familyExtrasResource(accountIds: () => string[]): ResourceRef<FamilyAccountExtras[] | undefined> {
    return resource({
      params: () => {
        const ids = accountIds();
        return ids.length ? ids : undefined;
      },
      loader: ({ params }) =>
        Promise.all(
          params.map(async (accountId) => {
            const [shares, history] = await Promise.all([
              this.client.get<SharesResponse>(`/accounts/${accountId}/shares`).catch(() => null),
              this.client.get<HistoryDto>(`/accounts/${accountId}/portfolio/history`, { range: 'ytd' }).catch(() => null),
            ]);
            return { accountId, shares, history };
          }),
        ),
    });
  }

  // ---------- writes ----------

  createAccount(body: NewAccountRequest): Promise<AccountDto> {
    return this.client.post<AccountDto>('/accounts', body);
  }

  /** Add a person without a login (a child) to the household. Returns the new person's id. */
  async addPerson(body: NewPersonRequest): Promise<string> {
    const person = await this.client.post<{ id: string }>('/household/persons', body);
    return person.id;
  }

  async updateGrant(accountId: string, grantId: string, patch: GrantPatch): Promise<Outcome<MemberDto>> {
    return outcome(this.client.patch<MemberDto | ApprovalDto>(`/accounts/${accountId}/grants/${grantId}`, patch));
  }

  revokeGrant(accountId: string, grantId: string): Promise<void> {
    return this.client.delete(`/accounts/${accountId}/grants/${grantId}`);
  }

  async putShares(accountId: string, shares: { personId: string; shareBp: number }[]): Promise<Outcome<SharesResponse>> {
    return outcome(this.client.put<SharesResponse | ApprovalDto>(`/accounts/${accountId}/shares`, { shares }));
  }

  closeAccount(accountId: string): Promise<Outcome<AccountDto>> {
    return outcome(this.client.post<AccountDto | ApprovalDto>(`/accounts/${accountId}/close`));
  }

  createInvitation(accountId: string, body: NewInvitation): Promise<CreatedInvitation> {
    return this.client.post<CreatedInvitation>(`/accounts/${accountId}/invitations`, body);
  }

  revokeInvitation(accountId: string, invitationId: string): Promise<void> {
    return this.client.delete(`/accounts/${accountId}/invitations/${invitationId}`);
  }

  /** Accept an invitation addressed to the signed-in user: returns the account just joined. */
  acceptInvitation(token: string): Promise<AccountDto> {
    return this.client.post<AccountDto>(`/invitations/${encodeURIComponent(token)}/accept`);
  }

  declineInvitation(token: string): Promise<void> {
    return this.client.post(`/invitations/${encodeURIComponent(token)}/decline`);
  }

  /** New guardian rules: applied at once with one guardian, otherwise an approval request for the others (202). */
  putChildPolicy(accountId: string, policy: ChildPolicyInput): Promise<Outcome<ChildPolicyDto>> {
    return outcome(this.client.put<ChildPolicyDto | ApprovalDto>(`/accounts/${accountId}/child-policy`, policy));
  }

  /** Sign or reject a multi-signature request (strong auth required). */
  decide(approvalId: string, decision: 'approved' | 'rejected'): Promise<ApprovalDto> {
    return this.client.post<ApprovalDto>(`/approvals/${approvalId}/decide`, { decision });
  }
}

function url(accountId: string | null | undefined, path: string): string | undefined {
  return accountId ? api(`/accounts/${accountId}${path}`) : undefined;
}

/**
 * `ApiClient` hides the status code, so a 202 is recognised by its body: approval requests carry `minApprovals`
 * and `action`, which none of the applied DTOs have.
 */
async function outcome<T>(request: Promise<T | ApprovalDto>): Promise<Outcome<T>> {
  const body = await request;
  if (body && typeof body === 'object' && 'minApprovals' in body && 'action' in body) {
    return { applied: false, approval: body as ApprovalDto };
  }
  return { applied: true, value: body as T };
}
