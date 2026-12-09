import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { api } from '../../../../core/api/api-client';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { ProgressBar } from '../../../../shared/charts';
import { formatEuro, formatInputAmount } from '../../../../shared/format';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';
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
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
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
/** Slider range without a plan to cap it. */
const SLIDER_MAX = 500;
const STEP = 10;
const PENDING_TEXT = 'Serve la firma degli altri titolari del conto: l’obiettivo vale quando avranno approvato.';

const ymKey = (ym: YearMonth) => `${ym.year}-${ym.month}`;
const floorStep = (v: number) => Math.max(0, Math.floor(v / STEP) * STEP);
const ceilStep = (v: number) => Math.max(0, Math.ceil(v / STEP) * STEP);

/** Short horizons stay liquid, long ones can be invested (6.3 advice). */
function holdingPolicy(monthsToDeadline: number): HoldingPolicyDto {
  return monthsToDeadline < 24 ? 'liquid' : monthsToDeadline > 120 ? 'growth' : 'balanced';
}

/** A plan item the goal can draw from, with what the account's other goals have not earmarked yet. */
interface Source {
  readonly item: PlanItemDto;
  readonly free: number;
}

/**
 * 6.2 Nuovo obiettivo — the summary card recomputes from amount, deadline and monthly saving. With
 * `?edit=<goal id>` the same form edits an existing goal (6.3 "Modifica"). New goals go on the active account; the
 * funding chips are the items of that account's active plan, and the monthly amount is earmarked from them in order,
 * each up to what the other goals leave free (D6). The goal and its funding are created in one call.
 *
 * Nothing is prefilled with made-up numbers: amount and deadline start empty, and the monthly amount follows what the
 * deadline needs (within what is free) until the person moves the slider.
 */
@Component({
  selector: 'mu-new-goal-page',
  imports: [
    RouterLink, TopAppBar, Page, IconPicker, TextField, Menu, ChipSet, Card, Slider, ListIcon, ProgressBar, Callout,
    BottomActions, Button, ActionHint,
  ],
  templateUrl: './new-goal-page.html',
  styleUrl: './new-goal-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewGoalPage {
  protected readonly store = inject(GoalsStore);
  private readonly session = inject(SessionService);
  private readonly nav = inject(NavigationHistory);
  private readonly snackbar = inject(Snackbar);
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

  /** Σ monthly amount the account's other goals earmark from each plan item (as the server counts it). */
  private readonly bookedByOthers = computed(() => {
    const booked = new Map<string, number>();
    for (const g of this.store.goals()) {
      if (g.accountId !== this.accountId() || g.id === this.editing()?.id) continue;
      for (const f of g.fundingSources) {
        if (f.planItemId) booked.set(f.planItemId, (booked.get(f.planItemId) ?? 0) + f.monthlyAmount);
      }
    }
    return booked;
  });

  private readonly items = computed<Source[]>(() => {
    if (!this.planRes.hasValue()) return [];
    const booked = this.bookedByOthers();
    return [...this.planRes.value().items]
      .filter(FUNDABLE)
      .sort((a, b) => a.sort - b.sort)
      .map((item) => ({ item, free: Math.max(0, item.resolvedAmount - (booked.get(item.id) ?? 0)) }));
  });
  protected readonly hasPlan = computed(() => !!this.coherence()?.planId);

  protected readonly title = computed(() => (this.edit() ? 'Modifica obiettivo' : 'Nuovo obiettivo'));
  protected readonly backLink = computed(() => (this.edit() ? `/goals/${this.edit()}` : '/goals'));
  protected readonly submitLabel = computed(() => (this.edit() ? 'Salva modifiche' : 'Crea obiettivo'));

  protected readonly icons = ICONS;
  protected readonly icon = linkedSignal(() => this.editing()?.icon ?? 'flight');
  protected readonly name = linkedSignal(() => this.editing()?.name ?? '');
  protected readonly amountText = linkedSignal(() => {
    const g = this.editing();
    return g ? formatInputAmount(g.target) : '';
  });

  private readonly today = monthOf();

  /** Deadline choices: every quarter for three years, then a few longer horizons, plus the goal's own deadline. */
  protected readonly deadlines = computed<MenuItem<string>[]>(() => {
    const list: YearMonth[] = [];
    for (let n = 3; n <= 36; n += 3) list.push(addMonths(this.today, n));
    for (const years of [4, 5, 7, 10, 15, 20, 25, 30]) list.push(addMonths(this.today, years * 12));
    const own = this.editing()?.deadlineMonth;
    if (own && monthsBetween(this.today, own) >= 0) list.push(own);
    return [...new Map(list.map((ym) => [ym.year * 12 + ym.month, ym])).values()]
      .sort((a, b) => a.year * 12 + a.month - (b.year * 12 + b.month))
      .map((ym) => ({ value: ymKey(ym), label: shortMonth(ym) }));
  });
  /** `''` until a deadline is chosen. */
  protected readonly deadlineKey = linkedSignal(() => {
    const own = this.editing()?.deadlineMonth;
    return own && monthsBetween(this.today, own) >= 0 ? ymKey(own) : '';
  });
  protected readonly deadline = computed<YearMonth | null>(() => {
    if (!this.deadlineKey()) return null;
    const [year, month] = this.deadlineKey().split('-').map(Number);
    return { year: year!, month: month! };
  });
  protected readonly deadlineLabel = computed(() => {
    const d = this.deadline();
    return d ? shortMonth(d) : '';
  });

  protected readonly sourceOptions = computed<ChipOption<string>[]>(() =>
    this.items().map((s) => ({ value: s.item.id, label: s.item.label })),
  );
  protected readonly sources = linkedSignal<readonly string[]>(() => {
    const items = this.items();
    const g = this.editing();
    if (g) return g.fundingSources.map((f) => f.planItemId).filter((id): id is string => items.some((s) => s.item.id === id));
    const withRoom = items.filter((s) => s.free > 0);
    const first = withRoom.find((s) => s.item.kind === 'savings') ?? withRoom[0];
    return first ? [first.item.id] : [];
  });
  private readonly chosen = computed(() => this.items().filter((s) => this.sources().includes(s.item.id)));

  /** What the chosen plan items still have free each month: the most this goal can earmark. */
  protected readonly capacity = computed(() => this.chosen().reduce((sum, s) => sum + s.free, 0));
  /** "Da «Risparmio Revolut» restano liberi € 140/mese". */
  protected readonly freeText = computed(() => {
    const chosen = this.chosen();
    if (!chosen.length) return '';
    const free = formatEuro(this.capacity(), { per: 'mese', reveal: true });
    return chosen.length === 1
      ? `Da «${chosen[0]!.item.label}» restano liberi ${free}`
      : `Dalle voci scelte restano liberi ${free}`;
  });

  /** An emergency fund's target follows Rischio's rule (months of expenses): shown, not edited here (H4). */
  protected readonly ruleTarget = computed(() => this.editing()?.dto.targetSource === 'emergency_rule');
  protected readonly amountNote = computed(() => {
    const months = this.editing()?.dto.targetMonths;
    if (!this.ruleTarget() || months == null) return '';
    const n = Number.isInteger(months) ? String(months) : String(months).replace('.', ',');
    return `${n} ${months === 1 ? 'mese' : 'mesi'} di spese, dalla regola di Rischio`;
  });

  protected readonly amount = computed(() => parseAmount(this.amountText()));
  protected readonly amountError = computed(() => {
    if (!this.amountText().trim()) return null;
    const a = this.amount();
    return a === null || a <= 0 ? 'Inserisci un importo valido' : null;
  });
  private readonly missing = computed(() => Math.max(0, (this.amount() ?? 0) - (this.editing()?.saved ?? 0)));

  /** Monthly amount the deadline needs, rounded up to the slider step. */
  private readonly needed = computed(() => {
    const d = this.deadline();
    return d && this.missing() > 0 ? ceilStep(planGoal(this.missing(), 0, d, null).minMonthly) : 0;
  });

  protected readonly sliderMax = computed(() => {
    if (this.items().length) return floorStep(this.capacity());
    return Math.max(SLIDER_MAX, ceilStep(this.needed()), ceilStep(this.editing()?.monthly ?? 0));
  });
  /** The person's choice; `null` = follow the suggestion (what the deadline needs, within what is free). */
  private readonly monthlyChoice = linkedSignal<number | null>(() => this.editing()?.monthly ?? null);
  protected readonly monthly = computed(() => this.monthlyChoice() ?? Math.min(this.needed(), this.sliderMax()));
  protected readonly sliderLabels = computed(() => [0, this.sliderMax() / 2, this.sliderMax()].map((v) => this.euro(v)));
  protected readonly euro = (v: number) => formatEuro(v, { reveal: true });

  protected setMonthly(v: number): void {
    this.monthlyChoice.set(v);
  }

  /** The funding sent to the API: the monthly amount split over the chosen items in plan order, within what is free. */
  private readonly funding = computed<FundingInput[]>(() => {
    const monthly = this.monthly();
    if (!this.items().length) return monthly > 0 ? [{ label: NO_PLAN_SOURCE, monthlyAmount: monthly }] : [];
    let left = monthly;
    return this.chosen()
      .map((s) => {
        const take = Math.min(left, s.free);
        left -= take;
        return { planItemId: s.item.id, monthlyAmount: take };
      })
      .filter((f) => f.monthlyAmount > 0);
  });

  /** Why the funding can't be saved, shown in the summary card instead of the projection. */
  protected readonly fundingError = computed(() => {
    if (!this.items().length || this.monthly() <= 0) return null;
    if (!this.sources().length) return 'Scegli almeno una voce del piano da cui arrivano i soldi.';
    const cap = this.capacity();
    return this.monthly() > cap
      ? `Dalle voci scelte restano liberi ${formatEuro(cap, { per: 'mese' })}: aggiungi una fonte o abbassa l'accantonamento.`
      : null;
  });

  /** Plan money not earmarked by the account's other goals (this goal's current share counts as free). */
  private readonly planFree = computed(() => {
    const free = this.coherence()?.unearmarked;
    if (free === null || free === undefined) return null;
    return free + (this.editing()?.monthly ?? 0);
  });

  protected readonly plan = computed(() => {
    const d = this.deadline();
    return d && this.amount() ? planGoal(this.missing(), this.monthly(), d, this.planFree()) : null;
  });
  protected readonly planOk = computed(() => !!this.plan()?.onTime && !this.fundingError());
  protected readonly planTone = computed(() => (!this.plan() ? 'high' : this.planOk() ? 'success' : 'warning'));
  protected readonly planColor = computed(() => (this.planOk() ? 'var(--mu-success)' : 'var(--mu-warning)'));
  protected readonly planTitle = computed(() => {
    if (this.fundingError()) return 'Le fonti non bastano';
    return this.plan()?.title ?? 'Quando ci arrivi?';
  });
  protected readonly planText = computed(() => {
    const plan = this.plan();
    if (this.fundingError()) return this.fundingError();
    if (!plan) return 'Scegli importo e scadenza: qui vedi quando raggiungi l’obiettivo.';
    // The slider can't go past what is free: suggest another source rather than "alza l'accantonamento".
    if (!plan.onTime && this.items().length && this.needed() > this.sliderMax()) {
      const free = formatEuro(this.capacity(), { per: 'mese' });
      return `Ti servono almeno ${formatEuro(this.needed(), { per: 'mese' })}, ma dalle voci scelte restano liberi ${free}: aggiungi un’altra voce o sposta la scadenza.`;
    }
    return plan.text;
  });

  protected readonly canWrite = computed(() => {
    const account = this.accountId();
    return !!account && this.session.can('goals.edit', account);
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pending = signal(false);

  /** What is still missing before the goal can be saved, as the next thing to do (G4). */
  protected readonly reason = computed(() => {
    if (!this.canWrite() || this.editMissing() || this.pending()) return 'Non puoi modificare questo obiettivo';
    if (!this.name().trim()) return 'Dai un nome all’obiettivo';
    if (!this.amountText().trim()) return 'Inserisci l’importo da raggiungere';
    if (this.amountError()) return 'Correggi l’importo';
    if (!this.deadline()) return 'Scegli entro quando';
    if (this.fundingError()) return this.items().length && !this.sources().length ? 'Scegli da dove arrivano i soldi' : 'Abbassa l’accantonamento mensile';
    return '';
  });

  protected async create(): Promise<void> {
    const account = this.accountId();
    if (this.reason() || !account || this.busy()) return;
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

  /** One call: the server creates the goal and its funding together, or nothing (422 `exceeds_item`). */
  private async add(account: string): Promise<void> {
    const deadline = this.deadline()!;
    const funding = this.funding();
    const res = await this.store.create(account, {
      name: this.name().trim(),
      icon: this.icon(),
      color: 'primary',
      targetAmount: this.amount()!,
      deadline: toApiMonth(deadline),
      holdingPolicy: holdingPolicy(monthsBetween(this.today, deadline)),
      ...(funding.length ? { funding } : {}),
    });
    if (res.kind === 'pending') return this.pending.set(true);
    this.snackbar.show(`Obiettivo «${res.value.name}» creato`);
    this.nav.finish(`/goals/${res.value.id}`);
  }

  private async save(account: string, g: Goal): Promise<void> {
    const res = await this.store.update(account, g.id, {
      name: this.name().trim(),
      ...(this.ruleTarget() ? {} : { targetAmount: this.amount()! }),
      deadline: toApiMonth(this.deadline()!),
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
    this.snackbar.show('Modifiche salvate');
    this.nav.finish(`/goals/${g.id}`);
  }
}
