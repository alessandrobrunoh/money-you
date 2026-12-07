import { formatDate } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { GoalsStore } from '../../../goals/data/goals-store';
import { DotTimeline, ProgressRing, TimelineItem } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { currentMonth, monthName, pctLabel } from '../../data/plan-view';
import {
  PlansApi,
  currentRunResource,
  isNoActivePlan,
  isNoPrice,
  planDetailResource,
  platformsResource,
  runHistoryResource,
} from '../../data/plans-api';
import { RunDto, RunItemDto, RunItemState } from '../../data/plans.dto';

const ITEM_ICON: Record<RunItemState, { icon: string; tone: 'success' | 'neutral' | 'warning' }> = {
  done: { icon: 'check', tone: 'success' },
  todo: { icon: 'radio_button_unchecked', tone: 'neutral' },
  paused: { icon: 'pause', tone: 'warning' },
  skipped: { icon: 'block', tone: 'neutral' },
};

const SECTIONS: { id: string; title: string; kinds: RunItemDto['kind'][] }[] = [
  { id: 'budget', title: 'Budget', kinds: ['spending'] },
  { id: 'risparmio', title: 'Risparmio', kinds: ['savings'] },
  { id: 'investimenti', title: 'Investimenti', kinds: ['investment', 'trading'] },
  { id: 'ribilancia', title: 'Ribilanciamento', kinds: ['rebalance'] },
];

interface MonthlyItem {
  id: string;
  name: string;
  detail: string;
  amount: number;
}

/** 4.4 Piano del mese — checklist of this month's run; checking an item saves it and updates totals and ring. */
@Component({
  selector: 'mu-monthly-plan-page',
  imports: [
    RouterLink,
    DotTimeline,
    ProgressRing,
    EuroPipe,
    BottomSheet,
    Button,
    Callout,
    Card,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Menu,
    Page,
    SectionHeader,
    TopAppBar,
  ],
  templateUrl: './monthly-plan-page.html',
  styleUrl: './monthly-plan-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MonthlyPlanPage {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly api = inject(PlansApi);
  private readonly portfolio = inject(PortfolioStore);
  private readonly goals = inject(GoalsStore);
  private readonly snackbar = inject(Snackbar);

  private readonly runRes = currentRunResource();
  private readonly historyRes = runHistoryResource();
  private readonly platformsRes = platformsResource();

  protected readonly run = computed(() => (this.runRes.hasValue() ? this.runRes.value() : null));
  private readonly planRes = planDetailResource(() => this.run()?.planVersionId);

  protected readonly icons = ITEM_ICON;
  protected readonly canEdit = computed(() => this.session.can('plan.edit'));

  protected readonly noPlan = computed(() => isNoActivePlan(this.runRes.error()));
  protected readonly loadError = computed(() => {
    const err = this.runRes.error();
    return err && !this.noPlan() ? errorMessage(err) : null;
  });

  private readonly month = computed(() => this.run()?.month ?? currentMonth());
  protected readonly title = computed(() => `Piano di ${monthName(this.month())}`);
  protected readonly subtitle = computed(() =>
    [this.session.me()?.household.name, this.session.activeAccount()?.name].filter(Boolean).join(' · '),
  );

  /** State each item had when first loaded: unchecking a done item goes back to it (e.g. paused). */
  private readonly initialStates = new Map<string, RunItemState>();
  /** Optimistic states while a change is being saved. */
  private readonly pending = signal<Record<string, RunItemState>>({});

  protected readonly states = computed<Record<string, RunItemState>>(() => {
    const out: Record<string, RunItemState> = {};
    for (const i of this.run()?.items ?? []) {
      if (!this.initialStates.has(i.id)) this.initialStates.set(i.id, i.state);
      out[i.id] = i.state;
    }
    return { ...out, ...this.pending() };
  });

  protected readonly sections = computed(() => {
    const run = this.run();
    if (!run) return [];
    const plan = this.planRes.hasValue() ? this.planRes.value() : null;
    const planItems = new Map((plan?.items ?? []).map((i) => [i.id, i]));
    const platforms = new Map((this.platformsRes.hasValue() ? this.platformsRes.value() : []).map((p) => [p.id, p.name]));
    const monthShort = formatDate(`${run.month}-01`, 'MMM', 'it-IT');
    const detail = (item: RunItemDto): string => {
      const pi = item.planItemId ? planItems.get(item.planItemId) : undefined;
      const parts: string[] = [];
      if (item.kind === 'spending') parts.push('tetto da Budget mensile');
      else if (pi?.pct) parts.push(pctLabel(pi.pct));
      else if (item.source === 'rebalance') parts.push('ribilanciamento');
      else if (item.source === 'manual') parts.push('solo questo mese');
      const platform = pi?.platformId ? platforms.get(pi.platformId) : undefined;
      if (platform) parts.push(platform);
      if (pi?.pacDay) parts.push(`PAC ${pi.pacDay} ${monthShort}`);
      if (item.state === 'paused') parts.push('in pausa');
      if (item.state === 'skipped') parts.push('saltata');
      return parts.join(' · ');
    };
    return SECTIONS.map((s) => {
      const items = run.items.filter((i) => s.kinds.includes(i.kind));
      const total = items.filter((i) => i.state !== 'skipped').reduce((sum, i) => sum + Math.abs(i.amount), 0);
      return {
        id: s.id,
        title: s.title,
        total: formatEuro(total),
        items: items.map<MonthlyItem>((i) => ({ id: i.id, name: i.label, detail: detail(i), amount: Math.abs(i.amount) })),
      };
    }).filter((s) => s.items.length > 0);
  });

  protected readonly planned = computed(() => this.run()?.progress.planned ?? 0);
  protected readonly doneAmount = computed(() => this.run()?.progress.done ?? 0);
  protected readonly doneCount = computed(() => this.run()?.progress.itemsDone ?? 0);
  protected readonly itemCount = computed(() => this.run()?.progress.itemsTotal ?? 0);
  protected readonly progress = computed(() => this.run()?.progress.pct ?? 0);
  protected readonly daysLeft = computed(() => this.run()?.progress.daysLeft ?? 0);
  /** Plan money this month will not invest (skipped items). */
  protected readonly skippedAmount = computed(() => this.run()?.progress.skipped ?? 0);
  protected readonly underPlan = computed(() => !!this.run()?.progress.underPlan);
  protected readonly planName = computed(() => this.run()?.planName ?? '');

  /** The last 12 months ending with this one; months without a run are left empty. */
  private readonly months = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(y, m - 1 - (11 - i), 1);
      return formatDate(d, 'yyyy-MM', 'it-IT');
    });
  });

  protected readonly timeline = computed<TimelineItem[]>(() => {
    const runs = new Map((this.historyRes.hasValue() ? this.historyRes.value() : []).map((r) => [r.month, r]));
    const current = this.month();
    return this.months().map((month) => {
      const name = monthName(month);
      const label = name.charAt(0).toUpperCase();
      if (month === current) {
        // `completed` (every item done, none skipped) is the one definition shared with Statistiche.
        return this.run()?.progress.completed
          ? { label, name, state: 'done' }
          : { label, name, state: 'current', progress: this.progress() };
      }
      const r = runs.get(month);
      if (!r) return { label, name, state: 'todo' };
      return { label, name, state: r.progress.completed ? 'done' : 'missed' };
    });
  });
  protected readonly completedMonths = computed(() => this.timeline().filter((t) => t.state === 'done').length);

  protected readonly menuItems = computed<MenuItem[]>(() => [
    ...(this.canEdit() && this.todoItems().length ? [{ value: 'skip', label: 'Salta il resto del mese', icon: 'event_busy' }] : []),
    { value: '/plans', label: 'I miei piani', icon: 'pie_chart' },
    { value: '/plans/targets', label: 'Target del patrimonio', icon: 'tune' },
    { value: '/plans/rebalance', label: 'Ribilancia', icon: 'balance' },
  ]);

  /** `?skip=1` (Home "Salta questo mese") opens the skip confirmation once the run is loaded. */
  readonly skip = input<string>();

  protected readonly error = signal<string | null>(null);
  /** Shown after an investment item was ticked without recording a purchase (no open holding, or no price). */
  protected readonly note = signal<string | null>(null);

  /**
   * Where ticking an investment item records the purchase: the open holding of the plan item's instrument on the
   * plan item's platform. `holding: null` when there is none; `undefined` for items that record nothing.
   */
  private target(item: RunItemDto): { holding: string | null; platform: string | undefined } | undefined {
    if (item.kind !== 'investment' && item.kind !== 'trading') return undefined;
    const plan = this.planRes.hasValue() ? this.planRes.value() : null;
    const pi = item.planItemId ? plan?.items.find((i) => i.id === item.planItemId) : undefined;
    if (!pi?.instrumentId) return undefined;
    const holding = this.portfolio
      .holdings()
      .find(
        (h) =>
          !h.closedAt &&
          h.instrument?.id === pi.instrumentId &&
          (!pi.platformId || h.platform?.id === pi.platformId),
      );
    const platforms = this.platformsRes.hasValue() ? this.platformsRes.value() : [];
    return { holding: holding?.id ?? null, platform: platforms.find((p) => p.id === pi.platformId)?.name };
  }

  protected async toggle(item: MonthlyItem): Promise<void> {
    const current = this.states()[item.id];
    const original = this.initialStates.get(item.id) ?? 'todo';
    const next: RunItemState = current === 'done' ? (original === 'done' ? 'todo' : original) : 'done';
    await this.setState(item, next, current);
  }

  /**
   * Saves an item's state. Ticking an investment records the purchase on the open holding of its instrument (D2) and
   * credits the goals it funds; the snackbar says what happened and "Annulla" puts the previous state back (the server
   * then reverses purchase and goal credit by itself).
   */
  private async setState(item: MonthlyItem, next: RunItemState, previous: RunItemState, undo = false): Promise<void> {
    const account = this.session.activeAccountId();
    const run = this.run();
    const before = run?.items.find((i) => i.id === item.id);
    if (!account || !run || !before || !this.canEdit() || this.pending()[item.id]) return;
    // Undoing needs no holding: the server reverses the recorded purchase and the goal credit by itself.
    const target = next === 'done' && !before.transactionId ? this.target(before) : undefined;
    this.pending.update((p) => ({ ...p, [item.id]: next }));
    this.error.set(null);
    this.note.set(null);
    try {
      let updated: RunDto;
      try {
        updated = await this.api.setRunItemState(account, run.id, item.id, next, target?.holding);
      } catch (err) {
        if (!target?.holding || !isNoPrice(err)) throw err;
        // No price to turn the amount into units: mark it done anyway and let the user record the purchase by hand.
        updated = await this.api.setRunItemState(account, run.id, item.id, next);
        this.note.set(`«${item.name}» è fatta, ma manca il prezzo dello strumento: nessun acquisto registrato. Registralo a mano dalla posizione.`);
      }
      if (target && !target.holding) {
        const where = target.platform ? ` su ${target.platform}` : '';
        this.note.set(`«${item.name}» è fatta, ma nessun acquisto registrato: non hai una posizione aperta di questo strumento${where}.`);
      }
      this.runRes.set(updated);
      this.historyRes.reload();
      const after = updated.items.find((i) => i.id === item.id);
      if (after?.transactionId !== before.transactionId) this.portfolio.reload();
      // Plan items credit the goals they fund (`goalId` is only set when exactly one goal was credited).
      if (before.planItemId || before.goalId || after?.goalId) this.goals.reload();
      if (!undo) this.confirm(item, next, previous, !!after?.transactionId && after.transactionId !== before.transactionId);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.pending.update(({ [item.id]: _done, ...rest }) => rest);
    }
  }

  private confirm(item: MonthlyItem, next: RunItemState, previous: RunItemState, bought: boolean): void {
    const amount = formatEuro(item.amount);
    const holding = bought ? this.holdingName(item.id) : null;
    const text =
      next !== 'done'
        ? `«${item.name}» di nuovo da fare`
        : bought
          ? `Acquisto di ${amount} registrato${holding ? ` su ${holding}` : ''}`
          : `«${item.name}» segnata come fatta`;
    this.snackbar.show(text, {
      action: 'Annulla',
      onAction: () => void this.setState(item, previous, next, true),
    });
  }

  private holdingName(itemId: string): string | null {
    const holdingId = this.run()?.items.find((i) => i.id === itemId)?.holdingId;
    const h = holdingId ? this.portfolio.holdings().find((x) => x.id === holdingId) : undefined;
    return h ? (h.instrument?.ticker ?? h.name) : null;
  }

  /* ------------------------------------------------------------------ skip the rest of the month */

  /** Items still to do: "Salta il resto del mese" sets them to `skipped`. */
  protected readonly todoItems = computed(() => (this.run()?.items ?? []).filter((i) => i.state === 'todo'));
  protected readonly skipOpen = signal(false);
  protected readonly skipTotal = computed(() => this.todoItems().reduce((sum, i) => sum + Math.abs(i.amount), 0));

  /**
   * Skips every item still to do (there is no run-level "skip" endpoint: one PATCH per item). The month then counts
   * as "sotto il piano"; "Annulla" puts the items back to do.
   */
  protected async skipRest(): Promise<void> {
    const account = this.session.activeAccountId();
    const run = this.run();
    const ids = this.todoItems().map((i) => i.id);
    if (!account || !run || !ids.length || this.skipping()) return;
    this.skipping.set(true);
    this.error.set(null);
    try {
      const updated = await this.setMany(account, run.id, ids, 'skipped');
      if (updated) this.runRes.set(updated);
      this.skipOpen.set(false);
      this.snackbar.show(`${ids.length === 1 ? '1 voce saltata' : `${ids.length} voci saltate`} questo mese`, {
        action: 'Annulla',
        onAction: () => void this.unskip(account, run.id, ids),
      });
    } catch (err) {
      this.error.set(errorMessage(err));
      this.runRes.reload();
    } finally {
      this.skipping.set(false);
      this.historyRes.reload();
    }
  }

  protected readonly skipping = signal(false);

  private async unskip(account: string, runId: string, ids: string[]): Promise<void> {
    try {
      const updated = await this.setMany(account, runId, ids, 'todo');
      if (updated) this.runRes.set(updated);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.runRes.reload();
    } finally {
      this.historyRes.reload();
    }
  }

  private async setMany(account: string, runId: string, ids: string[], state: RunItemState): Promise<RunDto | null> {
    let last: RunDto | null = null;
    for (const id of ids) last = await this.api.setRunItemState(account, runId, id, state);
    return last;
  }

  constructor() {
    let asked = false;
    effect(() => {
      if (asked || !this.skip() || !this.run()) return;
      asked = true;
      if (untracked(() => this.todoItems().length && this.canEdit())) this.skipOpen.set(true);
    });
  }

  protected go(value: string): void {
    if (value === 'skip') this.skipOpen.set(true);
    else void this.router.navigateByUrl(value);
  }
}
