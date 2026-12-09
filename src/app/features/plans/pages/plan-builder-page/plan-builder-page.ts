import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { ProgressBar, ProgressRing, StackedBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe, formatEuro, formatInputAmount } from '../../../../shared/format';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';
import { Amount } from '../../../../shared/ui/amount/amount';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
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
import { injectInWizard, wizardState } from '../../../../shared/ui/step-indicator/wizard';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlanItemSheet } from '../../components/plan-item-sheet/plan-item-sheet';
import { MISSING_CATEGORY, PLAN_TEMPLATE_OPTIONS, PRESET_ROWS, PlanTemplateId } from '../../data/plan-templates';
import {
  currentMonth,
  itemCatalog,
  itemDetail,
  parseNumber,
  pctLabel,
  rowColor,
  shortDate,
  targetsSumming100,
} from '../../data/plan-view';
import {
  PlansApi,
  budgetMonthResource,
  categoriesResource,
  instrumentsResource,
  planDetailResource,
  plansResource,
  platformsResource,
} from '../../data/plans-api';
import { AssetCategoryDto, PlanDetailDto, PlanItemDto, PlanItemInput } from '../../data/plans.dto';

/** A row of the builder: the `PUT items` input plus, for preset rows, the category role still to resolve. */
interface Row {
  key: string;
  input: PlanItemInput;
  /** Preset rows whose category the account doesn't have yet (bonds): created on "Continua". */
  role?: string;
}

/** Allowed gap between the rows' total and 100% (rounding of fixed amounts). */
const PCT_TOLERANCE = 0.05;

/** Item → `PUT items` input. Exactly one of pct/amount: keep the share when the item has one. */
function toInput(item: PlanItemDto): PlanItemInput {
  return {
    id: item.id,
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

/** Share of the monthly amount a row stands for, in points. */
function rowPct(input: PlanItemInput, monthly: number): number {
  if (input.pct !== null && input.pct !== undefined) return input.pct;
  return monthly > 0 ? ((input.amount ?? 0) / monthly) * 100 : 0;
}

/**
 * Category targets from the item split (D3: targets are the portfolio stock, items the monthly flows). Used when the
 * draft has no targets yet, or when a preset sets the split: they can be changed later in 4.5.
 */
function targetsFromRows(
  categoryIds: string[],
  rows: readonly PlanItemInput[],
  monthly: number,
): { categoryId: string; targetPct: number }[] | null {
  const sums = new Map(categoryIds.map((id) => [id, 0]));
  for (const r of rows) {
    const id = r.categoryId;
    if (id && sums.has(id)) sums.set(id, (sums.get(id) ?? 0) + rowPct(r, monthly));
  }
  return targetsSumming100(categoryIds.map((id) => ({ categoryId: id, targetPct: sums.get(id) ?? 0 })));
}

let nextKey = 0;

/**
 * 4.2 Nuovo piano · Versamenti mensili — what you buy every month, saved on a draft version. Every row opens a sheet
 * (instrument, kind, category, platform, % or fixed €), "Aggiungi" adds one, the monthly total is editable and the
 * rows must add up to 100% before "Continua". Presets replace the rows only after a confirmation once edited.
 */
@Component({
  selector: 'mu-plan-builder-page',
  imports: [
    RouterLink,
    ProgressBar,
    ProgressRing,
    StackedBar,
    EuroPipe,
    PercentPipe,
    ActionHint,
    Amount,
    BottomActions,
    BottomSheet,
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
    PlanItemSheet,
    StepIndicator,
    TextField,
    TopAppBar,
  ],
  templateUrl: './plan-builder-page.html',
  styleUrl: './plan-builder-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanBuilderPage {
  private readonly router = inject(Router);
  private readonly nav = inject(NavigationHistory);
  private readonly session = inject(SessionService);
  private readonly api = inject(PlansApi);
  /** The stepper only makes sense when the person came through "Nuovo piano" / "Continua la bozza". */
  protected readonly inWizard = injectInWizard('plan');

  /** `?id=` of the draft to edit; without it the newest draft is used, or a new one is created on "Continua". */
  readonly id = input<string>();

  private readonly plansRes = plansResource();
  private readonly plans = computed(() => (this.plansRes.hasValue() ? this.plansRes.value() : []));
  private readonly budgetRes = budgetMonthResource(currentMonth);
  private readonly platformsRes = platformsResource();
  private readonly instrumentsRes = instrumentsResource();
  private readonly categoriesRes = categoriesResource();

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

  protected readonly platforms = computed(() => (this.platformsRes.hasValue() ? this.platformsRes.value() : []));
  protected readonly categories = computed<AssetCategoryDto[]>(() =>
    (this.categoriesRes.hasValue() ? this.categoriesRes.value() : []).slice().sort((a, b) => a.sort - b.sort),
  );
  private readonly catalog = computed(() =>
    itemCatalog(this.platforms(), this.instrumentsRes.hasValue() ? this.instrumentsRes.value() : []),
  );
  protected readonly instruments = computed(() => this.catalog().instruments);

  protected readonly canEdit = computed(() => this.session.can('plan.edit') && !this.notDraft());
  /** "Bozza del 7 dic" rather than a version number (PL7). */
  protected readonly title = computed(() => {
    const v = this.version();
    return v ? `Bozza del ${shortDate(v.createdAt)}` : 'Nuova bozza';
  });

  /** D5: income − fixed costs − variable budget of this month. */
  protected readonly freeBudget = computed(() => (this.budgetRes.hasValue() ? this.budgetRes.value().availableForPlan : null));
  /** The saved amount; a first plan (no active version to copy) starts from what the budget leaves free. */
  private readonly baseMonthly = computed(
    () => this.version()?.monthlyAmount ?? this.active()?.monthlyAmount ?? Math.max(0, Math.floor(this.freeBudget() ?? 0)),
  );
  /** Set by the "Ogni mese dividi" sheet; `null` = the saved amount. */
  private readonly monthlyEdit = signal<number | null>(null);
  protected readonly monthly = computed(() => this.monthlyEdit() ?? this.baseMonthly());

  /** Bar scale of the per-row mini progress (35% fills ~87% as in the mockup). */
  protected readonly barMax = 40;

  protected readonly templateOptions: ChipOption<PlanTemplateId>[] = PLAN_TEMPLATE_OPTIONS.map((t) => ({
    value: t.id,
    label: t.label,
    icon: t.icon,
  }));

  /** Applied template; `null` = the draft as saved (or the active plan when there is no draft yet). */
  protected readonly template = signal<PlanTemplateId | null>(null);
  /** Rows changed by hand; `null` = the template's / draft's rows as they are. */
  private readonly edits = signal<Row[] | null>(null);

  private planRows(plan: PlanDetailDto): Row[] {
    return [...plan.items].sort((a, b) => a.sort - b.sort).map((item) => ({ key: item.id, input: toInput(item) }));
  }

  private readonly sourceRows = computed<Row[]>(() => {
    const id = this.template();
    const draft = this.version();
    const active = this.active();
    if (id === 'active') return active ? this.planRows(active) : [];
    if (id) {
      const byRole = new Map<string, string>();
      for (const c of this.categories()) if (!byRole.has(c.role)) byRole.set(c.role, c.id);
      return PRESET_ROWS[id].map((r, i) => {
        const categoryId = byRole.get(r.categoryRole) ?? null;
        return {
          key: `${id}-${i}`,
          input: { kind: r.kind, label: r.label, categoryId, pct: r.pct, amount: null },
          ...(categoryId ? {} : { role: r.categoryRole }),
        };
      });
    }
    if (draft) return this.planRows(draft);
    return active ? this.planRows(active) : [];
  });
  private readonly rawRows = computed(() => this.edits() ?? this.sourceRows());

  protected readonly rows = computed(() => {
    const monthly = this.monthly();
    const catalog = this.catalog();
    const categories = new Map(this.categories().map((c) => [c.id, c.label]));
    return this.rawRows().map((r, i) => {
      const pct = rowPct(r.input, monthly);
      const category = r.input.categoryId ? categories.get(r.input.categoryId) : r.role ? MISSING_CATEGORY[r.role as 'bond']?.label : null;
      const detail = itemDetail(
        { kind: r.input.kind, instrumentId: r.input.instrumentId ?? null, platformId: r.input.platformId ?? null, pacDay: r.input.pacDay ?? null },
        catalog,
      );
      return {
        key: r.key,
        name: r.input.label,
        detail: [detail, category, r.input.pct === null || r.input.pct === undefined ? 'importo fisso' : null].filter(Boolean).join(' · '),
        pct,
        amount: (monthly * pct) / 100,
        color: rowColor(r.input.kind, i),
      };
    });
  });

  protected readonly allocated = computed(() => Math.round(this.rows().reduce((sum, r) => sum + r.pct, 0) * 10) / 10);
  protected readonly balanced = computed(() => Math.abs(this.allocated() - 100) <= PCT_TOLERANCE);
  /** "Mancano 12% (€ 120)" / "12% in più". */
  protected readonly balanceText = computed(() => {
    const gap = Math.round((100 - this.allocated()) * 10) / 10;
    if (this.balanced()) return 'Tutto il mese è diviso tra le voci';
    const euro = formatEuro((Math.abs(gap) * this.monthly()) / 100);
    return gap > 0 ? `Mancano ${pctLabel(gap)} (${euro}) da dividere` : `Hai diviso ${pctLabel(-gap)} (${euro}) in più`;
  });

  protected readonly segments = computed(() => this.rows().map((r) => ({ value: r.pct, color: r.color, label: r.name })));

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Why "Continua" can't run yet. */
  protected readonly reason = computed(() => {
    if (!this.session.can('plan.edit')) return 'Non puoi modificare il piano di questo conto';
    if (this.notDraft()) return 'Questa versione non è più una bozza';
    if (this.monthly() <= 0) return 'Scegli quanto dividi ogni mese';
    if (!this.rows().length) return 'Aggiungi almeno una voce';
    return this.balanced() ? '' : `Le voci devono fare 100%: ${this.balanceText().toLowerCase()}`;
  });

  protected readonly menuItems = computed<MenuItem[]>(() =>
    this.draft() && this.canEdit() ? [{ value: 'delete', label: 'Elimina bozza', icon: 'delete', danger: true }] : [],
  );

  /* ------------------------------------------------------------------ row sheet */

  protected readonly sheetOpen = signal(false);
  /** Key of the row in the sheet; `null` = a new row. */
  private readonly editingKey = signal<string | null>(null);
  protected readonly editingInput = computed(() => {
    const key = this.editingKey();
    return key ? (this.rawRows().find((r) => r.key === key)?.input ?? null) : null;
  });
  /** Points left for a new row. */
  protected readonly freePct = computed(() => Math.max(0, 100 - this.allocated()));

  protected openRow(key: string | null): void {
    if (!this.canEdit()) return;
    this.editingKey.set(key);
    this.sheetOpen.set(true);
  }

  protected saveRow(input: PlanItemInput): void {
    const key = this.editingKey();
    const rows = this.rawRows();
    this.edits.set(
      key
        ? rows.map((r) => (r.key === key ? { key, input, ...(input.categoryId ? {} : r.role ? { role: r.role } : {}) } : r))
        : [...rows, { key: `new-${nextKey++}`, input }],
    );
  }

  protected removeRow(): void {
    const key = this.editingKey();
    if (key) this.edits.set(this.rawRows().filter((r) => r.key !== key));
  }

  /* ------------------------------------------------------------------ monthly amount sheet */

  protected readonly monthlyOpen = signal(false);
  protected readonly monthlyText = signal('');
  protected readonly monthlyValue = computed(() => parseNumber(this.monthlyText()));
  protected readonly monthlyError = computed(() => {
    if (!this.monthlyText().trim()) return null;
    const v = this.monthlyValue();
    return v === null || v <= 0 ? 'Inserisci un importo maggiore di zero' : null;
  });
  protected readonly monthlyReason = computed(() =>
    !this.monthlyText().trim() ? 'Inserisci l’importo' : this.monthlyError() ? 'Correggi l’importo' : '',
  );

  protected editMonthly(): void {
    if (!this.canEdit()) return;
    this.monthlyText.set(formatInputAmount(this.monthly()));
    this.monthlyOpen.set(true);
  }

  protected saveMonthly(): void {
    if (this.monthlyReason()) return;
    this.monthlyEdit.set(Math.round(this.monthlyValue()! * 100) / 100);
    this.monthlyOpen.set(false);
  }

  /* ------------------------------------------------------------------ templates */

  /** What the chips show: follows the applied template, and goes back to it when a replacement is cancelled. */
  protected readonly templateChip = linkedSignal<PlanTemplateId | null>(() => this.template());
  /** Template waiting for "Sostituisci" when the rows were edited by hand. */
  protected readonly pendingTemplate = signal<PlanTemplateId | null>(null);
  protected readonly confirmOpen = signal(false);

  constructor() {
    effect(() => {
      if (!this.confirmOpen()) untracked(() => this.templateChip.set(this.template()));
    });
  }
  protected readonly pendingLabel = computed(
    () => PLAN_TEMPLATE_OPTIONS.find((t) => t.id === this.pendingTemplate())?.label ?? '',
  );

  /** A chip (or unselecting one: back to the saved rows) replaces the rows; hand edits are lost only on confirm. */
  protected chooseTemplate(id: PlanTemplateId | null): void {
    if (id === this.template() && this.edits() === null) return;
    if (this.edits() === null) {
      this.applyTemplate(id);
      return;
    }
    this.pendingTemplate.set(id);
    this.confirmOpen.set(true);
  }

  protected applyTemplate(id: PlanTemplateId | null): void {
    this.template.set(id);
    this.edits.set(null);
    this.confirmOpen.set(false);
  }

  /* ------------------------------------------------------------------ save */

  /**
   * Saves rows and amount on the draft (creating it from the active plan if needed) and goes to the comparison (4.3).
   * A preset that needs a category the account doesn't have (bonds) creates it first.
   */
  protected async continue(): Promise<void> {
    const account = this.session.activeAccountId();
    if (!account || this.reason() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const itemsChanged = this.template() !== null || this.edits() !== null;
      let rows = this.rawRows();
      let createdCategory = false;
      for (const role of new Set(rows.filter((r) => r.role && !r.input.categoryId).map((r) => r.role!))) {
        const spec = MISSING_CATEGORY[role as 'bond'];
        if (!spec) continue;
        const cat = await this.api.createCategory(account, spec);
        createdCategory = true;
        rows = rows.map((r) => (r.role === role && !r.input.categoryId ? { key: r.key, input: { ...r.input, categoryId: cat.id } } : r));
      }
      if (createdCategory) this.categoriesRes.reload();

      let draft = this.draft();
      const isNew = !draft;
      if (!draft) {
        // A new draft copies targets and items of the active version ("Duplica come bozza").
        draft = await this.api.createDraft(
          account,
          this.activeId() ? { basedOnId: this.activeId() } : { monthlyAmount: this.monthly() },
        );
      }
      const monthly = this.monthly();
      const before = draft.monthlyAmount;
      // The items must fit the amount at every step: raise it before the new items, lower it after.
      if (monthly > before) draft = await this.api.updateDraft(account, draft.id, { monthlyAmount: monthly });
      if (itemsChanged || (isNew && !this.active())) {
        const ids = new Set(draft.items.map((i) => i.id));
        const inputs = rows.map(({ input: { id, ...rest } }) => (id && ids.has(id) ? { id, ...rest } : rest));
        draft = await this.api.putItems(account, draft.id, inputs);
      }
      if (monthly < before) draft = await this.api.updateDraft(account, draft.id, { monthlyAmount: monthly });

      const preset = this.template() !== null && this.template() !== 'active';
      if (preset || draft.targets.some((t) => t.targetPct === null)) {
        const ids = draft.targets.map((t) => t.categoryId);
        const derived = targetsFromRows(ids, rows.map((r) => r.input), monthly);
        // Without a usable split, new categories get 0 and the others keep their target.
        const targets =
          derived ?? targetsSumming100(draft.targets.map((t) => ({ categoryId: t.categoryId, targetPct: t.targetPct ?? 0 })));
        if (targets) draft = await this.api.putTargets(account, draft.id, targets);
      }
      this.plansRes.reload();
      void this.router.navigate(['/plans/approve'], {
        queryParams: { id: draft.id },
        state: this.inWizard ? wizardState('plan') : undefined,
      });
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
      this.nav.finish('/plans');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
