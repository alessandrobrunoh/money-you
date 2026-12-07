import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { ProgressBar, ProgressRing, StackedBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { StepIndicator } from '../../../../shared/ui/step-indicator/step-indicator';
import { wizardState } from '../../../../shared/ui/step-indicator/wizard';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PLAN_TEMPLATE_OPTIONS, PRESET_ROWS, PlanTemplateId } from '../../data/plan-templates';
import { currentMonth, itemCatalog, itemDetail, itemPct, rowColor, targetsSumming100 } from '../../data/plan-view';
import {
  PlansApi,
  budgetMonthResource,
  instrumentsResource,
  planDetailResource,
  plansResource,
  platformsResource,
} from '../../data/plans-api';
import { PlanDetailDto, PlanItemDto, PlanItemInput } from '../../data/plans.dto';

interface BuilderRow {
  key: string;
  name: string;
  detail: string;
  pct: number;
  color: string;
  input: PlanItemInput;
}

/** Item → `PUT items` input. Exactly one of pct/amount: keep the share when the item has one. */
function toInput(item: PlanItemDto, keepId: boolean): PlanItemInput {
  return {
    ...(keepId ? { id: item.id } : {}),
    kind: item.kind,
    label: item.label,
    categoryId: item.categoryId,
    instrumentId: item.instrumentId,
    platformId: item.platformId,
    pct: item.pct ?? null,
    amount: item.pct === null ? item.amount : null,
    pacDay: item.pacDay,
  };
}

/**
 * Category targets from the item split (D3: targets are the portfolio stock, items the monthly flows). Used only when
 * the draft has no targets yet (a plan started from scratch or a preset): they can be changed later in 4.5.
 */
function targetsFromRows(categoryIds: string[], rows: BuilderRow[]): { categoryId: string; targetPct: number }[] | null {
  const sums = new Map(categoryIds.map((id) => [id, 0]));
  for (const r of rows) {
    const id = r.input.categoryId;
    if (id && sums.has(id)) sums.set(id, (sums.get(id) ?? 0) + r.pct);
  }
  return targetsSumming100(categoryIds.map((id) => ({ categoryId: id, targetPct: sums.get(id) ?? 0 })));
}

/** 4.2 Nuovo piano · Allocazione — step 2 of 3: what you buy every month, saved on a draft version. */
@Component({
  selector: 'mu-plan-builder-page',
  imports: [
    RouterLink,
    ProgressBar,
    ProgressRing,
    StackedBar,
    EuroPipe,
    PercentPipe,
    Amount,
    BottomActions,
    Button,
    Callout,
    Card,
    ChipSet,
    Icon,
    IconButton,
    List,
    ListItem,
    Menu,
    Page,
    StepIndicator,
    TopAppBar,
  ],
  templateUrl: './plan-builder-page.html',
  styleUrl: './plan-builder-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanBuilderPage {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly portfolio = inject(PortfolioStore);
  private readonly api = inject(PlansApi);

  /** `?id=` of the draft to edit; without it the newest draft is used, or a new one is created on "Continua". */
  readonly id = input<string>();

  private readonly plansRes = plansResource();
  private readonly plans = computed(() => (this.plansRes.hasValue() ? this.plansRes.value() : []));
  private readonly budgetRes = budgetMonthResource(currentMonth);
  private readonly platformsRes = platformsResource();
  private readonly instrumentsRes = instrumentsResource();

  private readonly activeId = computed(() => this.plans().find((p) => p.status === 'active')?.id ?? null);
  private readonly draftId = computed(() => this.id() ?? this.plans().find((p) => p.status === 'draft')?.id ?? null);

  private readonly activeRes = planDetailResource(this.activeId);
  private readonly draftRes = planDetailResource(this.draftId);

  private readonly active = computed(() => (this.activeRes.hasValue() ? this.activeRes.value() : null));
  /** The version being edited (any status: a non-draft shows a notice instead of the editor). */
  private readonly version = computed(() => {
    const d = this.draftRes.hasValue() ? this.draftRes.value() : null;
    return d && d.id === this.draftId() ? d : null;
  });
  protected readonly draft = computed(() => (this.version()?.status === 'draft' ? this.version() : null));
  protected readonly notDraft = computed(() => {
    const v = this.version();
    return v && v.status !== 'draft' ? v : null;
  });

  private readonly catalog = computed(() =>
    itemCatalog(
      this.platformsRes.hasValue() ? this.platformsRes.value() : [],
      this.instrumentsRes.hasValue() ? this.instrumentsRes.value() : [],
    ),
  );

  protected readonly canEdit = computed(() => this.session.can('plan.edit'));
  protected readonly title = computed(() => {
    const n = this.version()?.number ?? Math.max(0, ...this.plans().map((p) => p.number)) + 1;
    return `Bozza v${n}`;
  });

  /** D5: income − fixed costs − variable budget of this month. */
  protected readonly freeBudget = computed(() => (this.budgetRes.hasValue() ? this.budgetRes.value().availableForPlan : null));
  /** The draft's amount; a first plan (no active version to copy) starts from what the budget leaves free. */
  protected readonly monthly = computed(
    () => this.version()?.monthlyAmount ?? this.active()?.monthlyAmount ?? Math.max(0, Math.floor(this.freeBudget() ?? 0)),
  );

  /** Bar scale of the per-row mini progress (35% fills ~87% as in the mockup). */
  protected readonly barMax = 40;

  protected readonly templateOptions: ChipOption<PlanTemplateId>[] = PLAN_TEMPLATE_OPTIONS.map((t) => ({
    value: t.id,
    label: t.label,
    icon: t.icon,
  }));

  /** Selected template chip; `null` = the draft as saved (or the active plan when there is no draft yet). */
  protected readonly template = signal<PlanTemplateId | null>(null);

  /** Category ids and keys of the account. */
  private readonly categories = computed(() => {
    const fromPlan = this.draft()?.targets ?? this.active()?.targets;
    if (fromPlan?.length) return fromPlan.map((t) => ({ id: t.categoryId, key: t.key }));
    return (this.portfolio.summary()?.allocation.categories ?? []).map((c) => ({ id: c.categoryId, key: c.key }));
  });

  private planRows(plan: PlanDetailDto, keepIds: boolean): BuilderRow[] {
    return plan.items.map((item, i) => ({
      key: item.id,
      name: item.label,
      detail: itemDetail(item, this.catalog()),
      pct: itemPct(item, plan.monthlyAmount),
      color: rowColor(item.kind, i),
      input: toInput(item, keepIds),
    }));
  }

  protected readonly rows = computed<BuilderRow[]>(() => {
    const id = this.template();
    // A version that is no longer a draft is shown read-only.
    const draft = this.version();
    const active = this.active();
    if (id === 'active') return active ? this.planRows(active, false) : [];
    if (id) {
      const byKey = new Map(this.categories().map((c) => [c.key, c.id]));
      return PRESET_ROWS[id].map((r, i) => ({
        key: `${id}-${i}`,
        name: r.label,
        detail: r.detail,
        pct: r.pct,
        color: rowColor(r.kind, i),
        input: { kind: r.kind, label: r.label, categoryId: byKey.get(r.categoryKey) ?? null, pct: r.pct },
      }));
    }
    if (draft) return this.planRows(draft, true);
    return active ? this.planRows(active, false) : [];
  });

  protected readonly allocated = computed(() => Math.round(this.rows().reduce((sum, r) => sum + r.pct, 0) * 10) / 10);

  protected readonly segments = computed(() =>
    this.rows().map((r) => ({ value: r.pct, color: r.color, label: r.name })),
  );

  protected readonly canContinue = computed(
    () => this.canEdit() && !this.notDraft() && this.rows().length > 0 && this.allocated() <= 100 && !this.busy(),
  );

  protected readonly menuItems = computed<MenuItem[]>(() =>
    this.draft() && this.canEdit() ? [{ value: 'delete', label: 'Elimina bozza', icon: 'delete' }] : [],
  );

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Saves the rows on the draft (creating it from the active plan if needed) and goes to the comparison (4.3). */
  protected async continue(): Promise<void> {
    const account = this.session.activeAccountId();
    if (!account || !this.canContinue()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      let draft = this.draft();
      const rows = this.rows();
      const changed = this.template() !== null;
      if (!draft) {
        // A new draft copies targets and items of the active version ("Duplica come bozza").
        draft = await this.api.createDraft(
          account,
          this.activeId() ? { basedOnId: this.activeId() } : { monthlyAmount: this.monthly() },
        );
        if (!this.active() || changed) draft = await this.api.putItems(account, draft.id, rows.map((r) => this.stripId(r.input)));
      } else if (changed) {
        draft = await this.api.putItems(account, draft.id, rows.map((r) => this.stripId(r.input)));
      }
      if (draft.targets.some((t) => t.targetPct === null)) {
        const targets = targetsFromRows(
          draft.targets.map((t) => t.categoryId),
          rows,
        );
        if (targets) draft = await this.api.putTargets(account, draft.id, targets);
      }
      this.plansRes.reload();
      void this.router.navigate(['/plans/approve'], { queryParams: { id: draft.id }, state: wizardState('plan') });
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async onMenu(value: string): Promise<void> {
    const account = this.session.activeAccountId();
    const draft = this.draft();
    if (value !== 'delete' || !account || !draft || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.removeDraft(account, draft.id);
      void this.router.navigateByUrl('/plans');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Rows from another version or a preset become new items of the draft. */
  private stripId(input: PlanItemInput): PlanItemInput {
    if (this.template() === null) return input;
    const { id: _id, ...rest } = input;
    return rest;
  }
}
