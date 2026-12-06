import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { api } from '../../../../core/api/api-client';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { ProgressBar } from '../../../../shared/charts';
import { formatEuro, formatNumber } from '../../../../shared/format';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconPicker, IconPickerOption } from '../../../../shared/ui/icon-picker/icon-picker';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { Slider } from '../../../../shared/ui/slider/slider';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { Goal } from '../../data/goal.model';
import {
  YearMonth,
  addMonths,
  monthOf,
  monthsBetween,
  parseAmount,
  planGoal,
  shortMonth,
  toApiMonth,
} from '../../data/goal-plan';
import { FundingInput, HoldingPolicyDto, PlanDetailDto, PlanItemDto } from '../../data/goals.dto';
import { GoalsStore } from '../../data/goals-store';

/** Icon choices; the picker draws them on flower, square, cookie, gem, circle, leaf (in order). */
const ICONS: IconPickerOption[] = [
  { value: 'flight', icon: 'flight', label: 'Viaggio' },
  { value: 'home', icon: 'home', label: 'Casa' },
  { value: 'directions_car', icon: 'directions_car', label: 'Auto' },
  { value: 'school', icon: 'school', label: 'Studio' },
  { value: 'laptop_mac', icon: 'laptop_mac', label: 'Tecnologia' },
  { value: 'redeem', icon: 'redeem', label: 'Regalo' },
];

/** Plan items a goal can draw from: everything but the variable spending (D6). */
const FUNDABLE = (item: PlanItemDto) => item.kind !== 'spending';
/** Label of the single source used when the account has no active plan to draw from. */
const NO_PLAN_SOURCE = 'Accantonamento mensile';
const SLIDER_MAX = 500;
/** Default deadline, as in the mockup (3.000 € at 180 €/mese, 18 months away: on time). */
const DEFAULT_DEADLINE_MONTHS = 18;
const PENDING_TEXT = 'Serve la firma degli altri titolari del conto: l’obiettivo vale quando avranno approvato.';

const ymKey = (ym: YearMonth) => `${ym.year}-${ym.month}`;

/** Short horizons stay liquid, long ones can be invested (6.3 advice). */
function holdingPolicy(monthsToDeadline: number): HoldingPolicyDto {
  return monthsToDeadline < 24 ? 'liquid' : monthsToDeadline > 120 ? 'growth' : 'balanced';
}

/**
 * 6.2 Nuovo obiettivo — the summary callout recomputes from amount, deadline and monthly saving. With
 * `?edit=<goal id>` the same form edits an existing goal (6.3 "Modifica"). New goals go on the active account;
 * the funding chips are the items of that account's active plan, and the monthly amount is earmarked from them in
 * order, each up to its own monthly amount (D6).
 */
@Component({
  selector: 'mu-new-goal-page',
  imports: [
    RouterLink, TopAppBar, Page, IconPicker, TextField, Menu, ChipSet, Card, Slider, ListIcon, ProgressBar, Callout,
    BottomActions, Button,
  ],
  templateUrl: './new-goal-page.html',
  styleUrl: './new-goal-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewGoalPage {
  protected readonly store = inject(GoalsStore);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  protected readonly pendingText = PENDING_TEXT;

  /** Query param `edit`: UUID of the goal to edit. */
  readonly edit = input<string>();

  /** The goal being edited; only its identity matters, so later list reloads don't reset the form. */
  protected readonly editing = computed<Goal | undefined>(() => this.store.byId(this.edit()), {
    equal: (a, b) => a?.id === b?.id,
  });
  protected readonly editMissing = computed(() => !!this.edit() && this.store.loaded() && !this.editing());

  protected readonly accountId = computed(() => this.editing()?.accountId ?? this.session.activeAccountId());
  protected readonly accountName = computed(() => this.store.accountName(this.accountId()));
  private readonly coherence = computed(() => this.store.coherence(this.accountId()));

  private readonly planRes = httpResource<PlanDetailDto>(() => {
    const account = this.accountId();
    const plan = this.coherence()?.planId;
    return account && plan ? api(`/accounts/${account}/plans/${plan}`) : undefined;
  });
  private readonly items = computed(() =>
    this.planRes.hasValue() ? [...this.planRes.value().items].filter(FUNDABLE).sort((a, b) => a.sort - b.sort) : [],
  );
  protected readonly hasPlan = computed(() => !!this.coherence()?.planId);

  protected readonly title = computed(() => (this.edit() ? 'Modifica obiettivo' : 'Nuovo obiettivo'));
  protected readonly backLink = computed(() => (this.edit() ? `/goals/${this.edit()}` : '/goals'));
  protected readonly submitLabel = computed(() => (this.edit() ? 'Salva modifiche' : 'Crea obiettivo'));

  protected readonly icons = ICONS;
  protected readonly icon = linkedSignal(() => this.editing()?.icon ?? 'flight');
  protected readonly name = linkedSignal(() => this.editing()?.name ?? '');
  protected readonly amountText = linkedSignal(() => {
    const g = this.editing();
    return g ? `${formatNumber(g.target, { decimals: 'auto' })} €` : '3.000 €';
  });

  private readonly today = monthOf();

  /** Deadline choices: every quarter from +4 to +40 months, plus the default and the goal's own deadline. */
  protected readonly deadlines = computed<MenuItem<string>[]>(() => {
    const list: YearMonth[] = [addMonths(this.today, DEFAULT_DEADLINE_MONTHS)];
    for (let n = 4; n <= 40; n += 3) list.push(addMonths(this.today, n));
    const own = this.editing()?.deadlineMonth;
    if (own && monthsBetween(this.today, own) >= 0) list.push(own);
    return [...new Map(list.map((ym) => [ym.year * 12 + ym.month, ym])).values()]
      .sort((a, b) => a.year * 12 + a.month - (b.year * 12 + b.month))
      .map((ym) => ({ value: ymKey(ym), label: shortMonth(ym) }));
  });
  protected readonly deadlineKey = linkedSignal(() => {
    const own = this.editing()?.deadlineMonth;
    return ymKey(own && monthsBetween(this.today, own) >= 0 ? own : addMonths(this.today, DEFAULT_DEADLINE_MONTHS));
  });
  protected readonly deadline = computed<YearMonth>(() => {
    const [year, month] = this.deadlineKey().split('-').map(Number);
    return { year: year!, month: month! };
  });
  protected readonly deadlineLabel = computed(() => shortMonth(this.deadline()));

  protected readonly sourceOptions = computed<ChipOption<string>[]>(() =>
    this.items().map((i) => ({ value: i.id, label: i.label })),
  );
  protected readonly sources = linkedSignal<readonly string[]>(() => {
    const items = this.items();
    const g = this.editing();
    if (g) return g.fundingSources.map((f) => f.planItemId).filter((id): id is string => items.some((i) => i.id === id));
    const first = items.find((i) => i.kind === 'savings') ?? items[0];
    return first ? [first.id] : [];
  });

  protected readonly monthly = linkedSignal(() => this.editing()?.monthly ?? 180);
  protected readonly sliderMax = computed(() => Math.max(SLIDER_MAX, Math.ceil((this.editing()?.monthly ?? 0) / 100) * 100));
  protected readonly sliderLabels = computed(() => ['0 €', `${this.sliderMax() / 2} €`, `${this.sliderMax()} €`]);
  protected readonly euro = (v: number) => `${v} €`;

  protected readonly amount = computed(() => parseAmount(this.amountText()));
  protected readonly amountError = computed(() => {
    const a = this.amount();
    return a === null || a <= 0 ? 'Inserisci un importo valido' : null;
  });

  /** Monthly amount of the selected plan items: the most the goal can earmark. */
  private readonly capacity = computed(() =>
    this.items()
      .filter((i) => this.sources().includes(i.id))
      .reduce((sum, i) => sum + i.resolvedAmount, 0),
  );

  /** The funding sent to the API: the monthly amount split over the selected items in plan order. */
  private readonly funding = computed<FundingInput[]>(() => {
    const monthly = this.monthly();
    const items = this.items();
    if (!items.length) return monthly > 0 ? [{ label: NO_PLAN_SOURCE, monthlyAmount: monthly }] : [];
    let left = monthly;
    return items
      .filter((i) => this.sources().includes(i.id))
      .map((i) => {
        const take = Math.min(left, i.resolvedAmount);
        left -= take;
        return { planItemId: i.id, monthlyAmount: take };
      });
  });

  /** Why the funding can't be saved, shown in the summary card instead of the projection. */
  protected readonly fundingError = computed(() => {
    if (!this.items().length || this.monthly() <= 0) return null;
    if (!this.sources().length) return 'Scegli almeno una voce del piano da cui arrivano i soldi.';
    const cap = this.capacity();
    return this.monthly() > cap
      ? `Le voci scelte valgono ${formatEuro(cap, { symbol: 'suffix' })}/mese: aggiungi una fonte o abbassa l'accantonamento.`
      : null;
  });

  /** Plan money not earmarked by the account's other goals (this goal's current share counts as free). */
  private readonly planFree = computed(() => {
    const free = this.coherence()?.unearmarked;
    if (free === null || free === undefined) return null;
    return free + (this.editing()?.monthly ?? 0);
  });

  protected readonly plan = computed(() => {
    const missing = Math.max(0, (this.amount() ?? 0) - (this.editing()?.saved ?? 0));
    return planGoal(missing, this.monthly(), this.deadline(), this.planFree());
  });
  protected readonly planOk = computed(() => this.plan().onTime && !this.fundingError());
  protected readonly planTone = computed(() => (this.planOk() ? 'success' : 'warning'));
  protected readonly planColor = computed(() => (this.planOk() ? 'var(--mu-success)' : 'var(--mu-warning)'));
  protected readonly planTitle = computed(() => (this.fundingError() ? 'Le fonti non bastano' : this.plan().title));
  protected readonly planText = computed(() => this.fundingError() ?? this.plan().text);

  protected readonly canWrite = computed(() => {
    const account = this.accountId();
    return !!account && this.session.can('goals.edit', account);
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pending = signal(false);
  /** Goal created by an earlier attempt whose funding failed: a retry only saves the funding. */
  private readonly createdId = signal<string | null>(null);

  protected readonly canCreate = computed(
    () =>
      !this.amountError() &&
      this.name().trim().length > 0 &&
      !this.fundingError() &&
      this.canWrite() &&
      !this.editMissing() &&
      !this.busy() &&
      !this.pending(),
  );

  protected async create(): Promise<void> {
    const account = this.accountId();
    if (!this.canCreate() || !account) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const g = this.editing();
      if (g) await this.save(account, g);
      else await this.add(account);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private async add(account: string): Promise<void> {
    let id = this.createdId();
    if (!id) {
      const res = await this.store.create(account, {
        name: this.name().trim(),
        icon: this.icon(),
        color: 'primary',
        targetAmount: this.amount()!,
        deadline: toApiMonth(this.deadline()),
        holdingPolicy: holdingPolicy(monthsBetween(this.today, this.deadline())),
      });
      if (res.kind === 'pending') return this.pending.set(true);
      id = res.value.id;
      this.createdId.set(id);
    }
    const funding = this.funding();
    if (funding.length) {
      const res = await this.store.putFunding(account, id, funding);
      if (res.kind === 'pending') return this.pending.set(true);
    }
    void this.router.navigate(['/goals']);
  }

  private async save(account: string, g: Goal): Promise<void> {
    const res = await this.store.update(account, g.id, {
      name: this.name().trim(),
      targetAmount: this.amount()!,
      deadline: toApiMonth(this.deadline()),
      ...(this.icon() !== g.icon ? { icon: this.icon() } : {}),
    });
    if (res.kind === 'pending') return this.pending.set(true);

    const funding = this.funding();
    const before = g.fundingSources.map((f) => `${f.planItemId ?? f.label}:${f.monthlyAmount}`).join('|');
    const after = funding.map((f) => `${f.planItemId ?? f.label}:${f.monthlyAmount}`).join('|');
    if (before !== after) {
      const res = await this.store.putFunding(account, g.id, funding);
      if (res.kind === 'pending') return this.pending.set(true);
    }
    void this.router.navigate(['/goals', g.id]);
  }
}
