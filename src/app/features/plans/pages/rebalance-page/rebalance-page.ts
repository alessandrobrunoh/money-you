import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { ProgressRing } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Checkbox } from '../../../../shared/ui/checkbox/checkbox';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { categoryColor, categoryShape, currentMonth, monthName, pctLabel } from '../../data/plan-view';
import {
  PlansApi,
  currentRunResource,
  isNoActivePlan,
  plansResource,
  rebalancePreviewResource,
} from '../../data/plans-api';
import { RebalanceMoveDto, RebalancePreviewDto, RunDto, RunItemDto } from '../../data/plans.dto';

type RebalanceMode = 'buy' | 'sell';

interface RebalanceAction {
  id: string;
  label: string;
  /** Euro; negative = sale. */
  amount: number;
  move: RebalanceMoveDto;
}

/** The run item `apply` created for a move: same category, same side, same amount. */
function runItemFor(run: RunDto | null, move: RebalanceMoveDto): RunItemDto | undefined {
  return run?.items.find(
    (i) =>
      i.source === 'rebalance' &&
      i.state !== 'skipped' &&
      i.categoryId === move.categoryId &&
      (move.side === 'buy' ? i.amount > 0 : i.amount < 0) &&
      Math.abs(Math.abs(i.amount) - move.amount) < 0.01,
  );
}

/** Callout text: what stays off target with buys only, what selling costs with buy + sell. */
function scenarioNote(p: RebalancePreviewDto): string {
  if (p.mode === 'full') {
    const sells = p.moves.filter((m) => m.side === 'sell').map((m) => m.label);
    if (!sells.length) return 'Con questo versamento torni al target senza vendere nulla.';
    return `Vendendo ${formatEuro(p.sold)} di ${sells.join(', ')} torni subito al target, ma sulle plusvalenze paghi le tasse.`;
  }
  const over = p.categories
    .map((c) => ({ c, gap: c.afterPct - c.targetPct }))
    .filter((x) => x.gap > 0.5)
    .sort((a, b) => b.gap - a.gap)[0];
  if (!over) return 'Con questo versamento torni al target: niente vendite, niente tasse.';
  return `${over.c.label} resta al ${pctLabel(over.c.afterPct)} finché i nuovi versamenti non la diluiscono: niente vendite, niente tasse.`;
}

/**
 * 4.6 Ribilancia — this month's deposit split by category from the server preview (buy-only vs buy + sell).
 * Moves are recorded as `rebalance` items of this month's run ("invece del piano standard": the plan items still to
 * do are skipped); checking a move marks that item done. The app never trades (D2).
 */
@Component({
  selector: 'mu-rebalance-page',
  imports: [
    ProgressRing,
    EuroPipe,
    Amount,
    Avatar,
    BottomActions,
    Button,
    ButtonGroup,
    Callout,
    Card,
    Checkbox,
    List,
    ListIcon,
    ListItem,
    Page,
    SectionHeader,
    TopAppBar,
  ],
  templateUrl: './rebalance-page.html',
  styleUrl: './rebalance-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RebalancePage {
  private readonly nav = inject(NavigationHistory);
  private readonly session = inject(SessionService);
  private readonly portfolio = inject(PortfolioStore);
  private readonly api = inject(PlansApi);

  private readonly plansRes = plansResource();
  private readonly runRes = currentRunResource();

  /** This month's deposit: the active plan's monthly amount. */
  protected readonly amount = linkedSignal(() => {
    const plans = this.plansRes.hasValue() ? this.plansRes.value() : [];
    return plans.find((p) => p.status === 'active')?.monthlyAmount ?? 0;
  });

  protected readonly modeOptions: ButtonGroupOption<RebalanceMode>[] = [
    { value: 'buy', label: 'Solo acquisti' },
    { value: 'sell', label: 'Anche vendite' },
  ];
  protected readonly mode = signal<RebalanceMode>('buy');

  private readonly previewRes = rebalancePreviewResource(() =>
    this.plansRes.hasValue() ? { amount: this.amount(), mode: this.mode() === 'buy' ? 'contributions' : 'full' } : null,
  );
  private readonly preview = computed(() => (this.previewRes.hasValue() ? this.previewRes.value() : null));
  private readonly run = computed(() => (this.runRes.hasValue() ? this.runRes.value() : null));

  protected readonly subtitle = `Versamento di ${monthName(currentMonth())} · invece del piano standard`;
  protected readonly canEdit = computed(() => this.session.can('plan.edit'));
  protected readonly noPlan = computed(() => isNoActivePlan(this.previewRes.error()) || isNoActivePlan(this.runRes.error()));
  protected readonly loadError = computed(() => {
    const err = this.previewRes.error();
    return err && !this.noPlan() ? errorMessage(err) : null;
  });

  protected readonly scoreNow = computed(() => Math.round(this.preview()?.adherenceBefore ?? this.portfolio.adherence()));
  protected readonly scoreAfter = computed(() => Math.round(this.preview()?.adherenceAfter ?? 0));
  protected readonly note = computed(() => {
    const p = this.preview();
    return p ? scenarioNote(p) : '';
  });

  /** One card per category with its move. */
  protected readonly platforms = computed(() => {
    const p = this.preview();
    if (!p) return [];
    const cats = new Map(p.categories.map((c, i) => [c.categoryId, { color: c.color, index: i }]));
    return p.moves.map((m, i) => {
      const cat = cats.get(m.categoryId);
      const amount = m.side === 'buy' ? m.amount : -m.amount;
      const action: RebalanceAction = {
        id: `${m.categoryId}:${m.side}`,
        label: `${m.side === 'buy' ? 'Compra' : 'Vendi'} ${m.label}`,
        amount,
        move: m,
      };
      return {
        id: action.id,
        name: m.label,
        initials: m.label.charAt(0).toUpperCase(),
        shape: categoryShape(cat?.index ?? i),
        // soft category colour: readable initials whatever colour the user picked
        color: `color-mix(in srgb, ${categoryColor(cat?.color)} 35%, var(--mu-surface-container-lowest))`,
        total: amount,
        actions: [action],
      };
    });
  });

  private readonly actions = computed(() => this.platforms().flatMap((p) => p.actions));

  /** Ids of the moves whose run item is done. */
  protected readonly executed = computed<ReadonlySet<string>>(() => {
    const run = this.run();
    return new Set(this.actions().filter((a) => runItemFor(run, a.move)?.state === 'done').map((a) => a.id));
  });

  protected readonly allExecuted = computed(
    () => this.actions().length > 0 && this.actions().every((a) => this.executed().has(a.id)),
  );

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async setExecuted(action: RebalanceAction, checked: boolean): Promise<void> {
    await this.mutate(async (account) => {
      const run = await this.ensureApplied(account);
      const item = runItemFor(run, action.move);
      if (!item) return run;
      return this.api.setRunItemState(account, run.id, item.id, checked ? 'done' : 'todo');
    });
  }

  protected async markAll(): Promise<void> {
    if (this.allExecuted() || !this.canEdit()) {
      this.nav.finish('/plans/monthly');
      return;
    }
    await this.mutate(async (account) => {
      let run = await this.ensureApplied(account);
      for (const a of this.actions()) {
        const item = runItemFor(run, a.move);
        if (item && item.state !== 'done') run = await this.api.setRunItemState(account, run.id, item.id, 'done');
      }
      return run;
    });
  }

  /** Records the current moves on this month's run unless they are already there. */
  private async ensureApplied(account: string): Promise<RunDto> {
    const run = this.run();
    const p = this.preview();
    if (run && this.actions().every((a) => runItemFor(run, a.move))) return run;
    if (!p) throw new Error('preview not loaded');
    const applied = await this.api.applyRebalance(account, { amount: p.amount, mode: p.mode, replacePlanItems: true });
    return applied.run;
  }

  private async mutate(work: (account: string) => Promise<RunDto>): Promise<void> {
    const account = this.session.activeAccountId();
    if (!account || this.busy() || !this.canEdit()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.runRes.set(await work(account));
    } catch (err) {
      this.error.set(errorMessage(err));
      this.runRes.reload();
    } finally {
      this.busy.set(false);
    }
  }
}
