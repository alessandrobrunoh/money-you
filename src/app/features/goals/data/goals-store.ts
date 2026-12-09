import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { Goal } from './goal.model';
import { toGoal } from './goal-view';
import {
  ApprovalRequestDto,
  CoherenceDto,
  ContributionResultDto,
  CreateGoalBody,
  FundingInput,
  GoalDetailDto,
  HouseholdGoalsDto,
  UpdateGoalBody,
  isApprovalRequest,
} from './goals.dto';

/**
 * Result of a write: applied now, or turned into an approval request (202) other holders must sign. The goal
 * endpoints apply at once today (`routes/goals` never answers 202); the pending branch is kept as a harmless guard in
 * case goal changes on joint accounts start requiring signatures.
 */
export type GoalWrite<T> = { kind: 'applied'; value: T } | { kind: 'pending'; request: ApprovalRequestDto };

function outcome<T>(body: T | ApprovalRequestDto): GoalWrite<T> {
  return isApprovalRequest(body) ? { kind: 'pending', request: body } : { kind: 'applied', value: body as T };
}

/**
 * Goals of every account the user can see in the household (`GET /goals`, 6.1 "Famiglia · N conti"), plus the goal
 * commands of 6.2/6.3. Reloads when the session changes; each command reloads the list once it succeeds.
 */
@Injectable({ providedIn: 'root' })
export class GoalsStore {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);

  private readonly householdRes = httpResource<HouseholdGoalsDto>(() => (this.session.me() ? api('/goals') : undefined));

  private readonly data = computed(() => (this.householdRes.hasValue() ? this.householdRes.value() : null));

  /** True once the list has loaded (or failed), so screens can tell "loading" from "not found". */
  readonly loaded = computed(() => this.data() !== null || this.householdRes.error() !== undefined);
  readonly error = computed(() => this.householdRes.error() ?? null);

  readonly goals = computed<Goal[]>(() =>
    (this.data()?.accounts ?? []).flatMap((a) => a.goals.map((g) => toGoal(g, a.accountName, a.coherence.warnings))),
  );

  /**
   * "Ogni euro ha un solo obiettivo": per account with goals, the patrimonio already put aside for them, the
   * patrimonio itself and what is still free (`null` without `balance.view`), and whether the goals went over it.
   */
  readonly allocation = computed(() =>
    (this.data()?.accounts ?? [])
      .filter((a) => a.goals.length > 0)
      .map((a) => ({
        accountId: a.accountId,
        accountName: a.accountName,
        earmarked: a.coherence.earmarked,
        wealth: a.coherence.wealth,
        free: a.coherence.freeWealth,
        over: a.coherence.warnings.some((w) => w.code === 'saved_exceeds_wealth'),
      })),
  );

  /** Accounts of the household the user can see ("Famiglia · 4 conti"). */
  readonly accountCount = computed(() => this.data()?.accounts.length ?? 0);

  /** 6.1 header tiles (computed by the server). */
  readonly totalSaved = computed(() => this.data()?.summary.totalSaved ?? 0);
  readonly totalMonthly = computed(() => this.data()?.summary.totalMonthly ?? 0);
  readonly onTrackCount = computed(() => this.data()?.summary.onTrack ?? 0);

  byId(id: string | null | undefined): Goal | undefined {
    return this.goals().find((g) => g.id === id);
  }

  /** Account name as the goals list knows it. */
  accountName(accountId: string | null | undefined): string {
    return this.data()?.accounts.find((a) => a.accountId === accountId)?.accountName ?? '';
  }

  /** Goal funding of an account against its active plan (D6): plan id, unearmarked amount, warnings. */
  coherence(accountId: string | null | undefined): CoherenceDto | null {
    return this.data()?.accounts.find((a) => a.accountId === accountId)?.coherence ?? null;
  }

  reload(): void {
    this.householdRes.reload();
  }

  /** 6.2: creates a goal on `accountId` (`POST /accounts/{a}/goals`). */
  async create(accountId: string, body: CreateGoalBody): Promise<GoalWrite<GoalDetailDto>> {
    const res = outcome(await this.client.post<GoalDetailDto | ApprovalRequestDto>(`/accounts/${accountId}/goals`, body));
    this.reload();
    return res;
  }

  /** 6.2 edit mode: changes name, icon, amount or deadline (`PATCH`). */
  async update(accountId: string, goalId: string, body: UpdateGoalBody): Promise<GoalWrite<GoalDetailDto>> {
    const res = outcome(
      await this.client.patch<GoalDetailDto | ApprovalRequestDto>(`/accounts/${accountId}/goals/${goalId}`, body),
    );
    this.reload();
    return res;
  }

  /** Replaces the funding sources: plan items with the monthly amount each one earmarks (D6). */
  async putFunding(accountId: string, goalId: string, sources: FundingInput[]): Promise<GoalWrite<GoalDetailDto>> {
    const res = outcome(
      await this.client.put<GoalDetailDto | ApprovalRequestDto>(`/accounts/${accountId}/goals/${goalId}/funding`, {
        sources,
      }),
    );
    this.reload();
    return res;
  }

  /** 6.3 "Aggiungi soldi": one-off contribution (negative = withdrawal). */
  async addMoney(accountId: string, goalId: string, amount: number, note?: string): Promise<GoalWrite<ContributionResultDto>> {
    const res = outcome(
      await this.client.post<ContributionResultDto | ApprovalRequestDto>(
        `/accounts/${accountId}/goals/${goalId}/contributions`,
        { amount, note },
      ),
    );
    this.reload();
    return res;
  }

  /** 6.3 menu: deletes the goal for good (`DELETE`); its funding stops earmarking the plan. */
  async remove(accountId: string, goalId: string): Promise<void> {
    await this.client.delete(`/accounts/${accountId}/goals/${goalId}`);
    this.reload();
  }

  /** 6.3 menu: archives the goal (the API keeps it, it leaves the list). */
  async archive(accountId: string, goalId: string): Promise<GoalWrite<GoalDetailDto>> {
    const res = outcome(
      await this.client.post<GoalDetailDto | ApprovalRequestDto>(`/accounts/${accountId}/goals/${goalId}/archive`),
    );
    this.reload();
    return res;
  }
}
