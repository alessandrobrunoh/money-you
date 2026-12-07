import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { ProgressBar, ProgressRing } from '../../../../shared/charts';
import { EuroPipe, PercentPipe, formatDay, formatEuro, formatInputAmount } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { Fab } from '../../../../shared/ui/fab/fab';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { ExpenseCategory, ExpenseSheet } from '../../components/expense-sheet/expense-sheet';
import { BudgetApi } from '../../data/budget-api';
import { CategoryStatus, ExpenseDto } from '../../data/budget.dto';
import { monthNameOf, parseItNumber, shapeAt } from '../../data/budget-format';

interface CategoryRow {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly shape: ShapeName;
  /** Spent so far this month, €. */
  readonly spent: number;
  /** Monthly cap, €. */
  readonly cap: number;
  readonly state: CategoryStatus;
  readonly pct: number;
}

/** Share of each category's unused headroom that "Riduci tetti" gives back to investing. */
const CAP_REDUCTION_SHARE = 0.5;
/**
 * Fixed costs should stay under this share of income (%). Local constant: the API has no per-account target
 * (`/budget/{month}` only returns `fixedCostsPctOfIncome`).
 */
const FIXED_COSTS_TARGET_PCT = 42;

/** Caps and variable budget before "Riduci tetti", to undo it. */
interface CapCut {
  readonly amount: number;
  readonly caps: ReadonlyMap<string, number>;
  readonly variableBudget: number;
}

/** Expenses shown under "Ultime spese". */
const RECENT_EXPENSES = 4;

/**
 * 5.1 Budget mensile — "Budget di dicembre": what is left to spend, month summary, category caps, the latest
 * expenses ("Aggiungi spesa" records one) and the way into recurring costs, investment costs and taxes.
 */
@Component({
  selector: 'mu-budget-page',
  imports: [
    RouterLink,
    Amount,
    BottomSheet,
    Button,
    Callout,
    Card,
    ErrorState,
    EuroPipe,
    ExpenseSheet,
    Fab,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Media,
    Page,
    PercentPipe,
    ProgressBar,
    ProgressRing,
    SectionHeader,
    TextField,
    TopAppBar,
  ],
  templateUrl: './budget-page.html',
  styleUrl: './budget-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetPage {
  protected readonly data = inject(BudgetApi);

  constructor() {
    this.data.use('budget', 'expenses');
  }

  protected readonly canEdit = this.data.canEdit;
  protected readonly summary = this.data.budget;

  /** B9: nothing set yet (Cointestato): a setup card instead of "€ 0 su € 0". */
  protected readonly needsSetup = computed(() => {
    const s = this.summary();
    return !!s && s.settingsSource === 'default' && s.expectedIncome === 0 && s.variableBudget === 0;
  });

  protected readonly monthName = computed(() => monthNameOf(this.summary()?.month ?? this.data.month));
  /** Days left in the month, today included. */
  protected readonly daysLeft = computed(() => {
    const s = this.summary();
    return s ? Math.max(0, s.daysInMonth - s.daysPassed + 1) : 0;
  });
  protected readonly daysLeftText = computed(() => {
    const n = this.daysLeft();
    return n === 1 ? 'ultimo giorno del mese' : `${n} giorni alla fine del mese`;
  });
  protected readonly income = computed(() => this.summary()?.expectedIncome ?? 0);
  /** Fixed costs that fall due this month. */
  protected readonly fixedCosts = computed(() => this.summary()?.fixedCostsTotal ?? 0);
  /** Their monthly average over the year, the "Costi ricorrenti" total. */
  protected readonly fixedCostsAverage = computed(() => this.summary()?.fixedCostsMonthlyAverage ?? 0);
  protected readonly variableBudget = computed(() => this.summary()?.variableBudget ?? 0);
  protected readonly spent = computed(() => this.summary()?.totalSpent ?? 0);
  protected readonly remaining = computed(() => this.summary()?.remainingBudget ?? 0);
  protected readonly overBudget = computed(() => this.summary()?.overBudget ?? false);
  protected readonly heroColor = computed(() => (this.overBudget() ? 'var(--mu-error)' : 'var(--mu-primary)'));
  protected readonly spentPct = computed(() => Math.min(100, this.summary()?.spentPct ?? 0));
  /** D5: income − fixed costs − variable budget, computed by the server. */
  protected readonly savings = computed(() => this.summary()?.availableForPlan ?? 0);
  protected readonly fixedCostsPct = computed(() => this.summary()?.fixedCostsPctOfIncome ?? 0);
  protected readonly fixedCostsTargetPct = FIXED_COSTS_TARGET_PCT;

  protected readonly incomeNote = computed(() => {
    const s = this.summary();
    if (s?.settingsSource === 'inherited' && s.settingsFrom) return `Come a ${monthNameOf(s.settingsFrom)}`;
    if (s?.settingsSource === 'default') return 'Non ancora impostate';
    return 'Stipendio e altre entrate';
  });

  /** `fixedCostsTotal` is what falls due this month; the monthly average is shown next to it. */
  protected readonly fixedCostsNote = computed(() =>
    (this.summary()?.fixedCosts.length ?? 0) > 0 ? 'In scadenza questo mese' : 'Nessuno in scadenza questo mese',
  );

  // ---------- expenses ----------

  protected readonly expenseCategories = computed<ExpenseCategory[]>(() =>
    (this.summary()?.categories ?? []).map((c) => ({ id: c.id, label: c.label, icon: c.icon })),
  );
  protected readonly expenseCount = computed(() => this.data.expenses().length);
  protected readonly recentExpenses = computed(() => {
    const byId = new Map(this.expenseCategories().map((c) => [c.id, c]));
    return this.data
      .expenses()
      .slice(0, RECENT_EXPENSES)
      .map((expense) => {
        const c = expense.budgetCategoryId ? byId.get(expense.budgetCategoryId) : undefined;
        return {
          expense,
          icon: c?.icon ?? 'receipt_long',
          supporting: `${c?.label ?? 'Senza categoria'} · ${formatDay(expense.day, { weekday: true })}`,
        };
      });
  });

  protected readonly expenseSheetOpen = signal(false);
  protected readonly editingExpense = signal<ExpenseDto | null>(null);

  protected addExpense(): void {
    this.editingExpense.set(null);
    this.expenseSheetOpen.set(true);
  }

  protected editExpense(e: ExpenseDto): void {
    if (!this.canEdit()) return;
    this.editingExpense.set(e);
    this.expenseSheetOpen.set(true);
  }

  protected readonly rows = computed<CategoryRow[]>(() =>
    (this.summary()?.categories ?? []).map((c, i) => ({
      id: c.id,
      label: c.label,
      icon: c.icon,
      shape: shapeAt(i),
      spent: c.spent,
      cap: c.cap,
      state: c.status,
      pct: Math.min(100, c.usedPct),
    })),
  );
  protected readonly overCategory = computed(() => this.rows().find((r) => r.state === 'over'));

  /** Set after "Riduci tetti" until undone or the page is left. */
  protected readonly capCut = signal<CapCut | null>(null);
  protected readonly capBusy = signal(false);
  protected readonly capError = signal('');

  protected readonly alertText = computed(() => {
    const cut = this.capCut();
    if (cut) {
      return `Tetti ridotti di ${formatEuro(cut.amount)}: a fine mese restano ${formatEuro(this.savings())} da investire.`;
    }
    const over = this.overCategory();
    if (!over) return '';
    const excess = formatEuro(over.spent - over.cap);
    const tail = this.savings() <= 0 ? 'a fine mese non resta nulla da investire.' : `restano solo ${formatEuro(this.savings())} da investire.`;
    return `${over.label} ha già superato il tetto di ${excess}. Se continui così, ${tail}`;
  });

  /** Under "Risparmio previsto": how the month's leftover compares with the active plan (D5, server `planGap`). */
  protected readonly savingsNote = computed(() => {
    const s = this.summary();
    if (s?.activePlan && s.planMonthlyAmount > 0) {
      return s.planExceedsAvailable
        ? `Il piano ne chiede ${formatEuro(s.planMonthlyAmount)}: mancano ${formatEuro(-s.planGap)}`
        : `Piano ${formatEuro(s.planMonthlyAmount)} · avanzano ${formatEuro(s.planGap)}`;
    }
    return this.savings() > 0 ? 'Da investire a fine mese' : 'Niente da investire se non cambi';
  });

  /** The active plan asks more than the month leaves (`planExceedsAvailable`). */
  protected readonly planGapText = computed(() => {
    const s = this.summary();
    if (!s?.activePlan || !s.planExceedsAvailable) return '';
    return `Il piano «${s.activePlan.name}» chiede ${formatEuro(s.planMonthlyAmount)} al mese, ma dopo costi fissi e budget variabile ne restano ${formatEuro(Math.max(0, s.availableForPlan))}. Riduci il budget variabile o aggiorna il piano.`;
  });

  /** Budget not given to any category, and spending without a category. */
  protected readonly unassignedText = computed(() => {
    const s = this.summary();
    if (!s) return '';
    const parts: string[] = [];
    if (s.unallocatedBudget > 0) parts.push(`${formatEuro(s.unallocatedBudget)} del budget variabile non sono assegnati a nessuna categoria.`);
    if (s.unallocatedBudget < 0) parts.push(`I tetti superano il budget variabile di ${formatEuro(-s.unallocatedBudget)}.`);
    if (s.uncategorizedSpent > 0) parts.push(`${formatEuro(s.uncategorizedSpent)} spesi senza categoria.`);
    return parts.join(' ');
  });

  protected readonly barColor: Record<CategoryStatus, string> = {
    ok: 'var(--mu-primary)',
    warning: 'var(--mu-warning)',
    over: 'var(--mu-error)',
  };

  protected readonly categoryIconTone = (state: CategoryStatus) => (state === 'over' ? 'error' : 'secondary');

  /** Gives back part of the unused headroom of every category still under its cap: lowers the caps and the variable budget. */
  protected async reduceCaps(): Promise<void> {
    const s = this.summary();
    if (!s || this.capBusy()) return;
    let cut = 0;
    const next = new Map<string, number>();
    const before = new Map<string, number>();
    for (const c of s.categories) {
      if (c.spent >= c.cap) continue;
      const delta = Math.floor(((c.cap - c.spent) * CAP_REDUCTION_SHARE) / 10) * 10;
      if (delta <= 0) continue;
      cut += delta;
      before.set(c.id, c.cap);
      next.set(c.id, c.cap - delta);
    }
    if (cut === 0) return;
    await this.run(async () => {
      await this.data.saveCaps(next);
      await this.data.saveMonth(s.expectedIncome, Math.max(0, s.variableBudget - cut));
      this.capCut.set({ amount: cut, caps: before, variableBudget: s.variableBudget });
    });
  }

  protected async resetCaps(): Promise<void> {
    const cut = this.capCut();
    const s = this.summary();
    if (!cut || !s || this.capBusy()) return;
    await this.run(async () => {
      await this.data.saveCaps(cut.caps);
      await this.data.saveMonth(s.expectedIncome, cut.variableBudget);
      this.capCut.set(null);
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.capBusy.set(true);
    this.capError.set('');
    try {
      await action();
    } catch (err) {
      this.capError.set(errorMessage(err));
    } finally {
      this.capBusy.set(false);
    }
  }

  // ---------- "Modifica budget": income and variable budget ----------

  protected readonly monthSheetOpen = signal(false);
  protected readonly incomeText = signal('');
  protected readonly budgetText = signal('');
  protected readonly monthBusy = signal(false);
  protected readonly monthError = signal('');

  protected openMonthSheet(): void {
    this.incomeText.set(formatInputAmount(this.income()));
    this.budgetText.set(formatInputAmount(this.variableBudget()));
    this.monthError.set('');
    this.monthSheetOpen.set(true);
  }

  protected async saveMonth(): Promise<void> {
    const income = parseItNumber(this.incomeText());
    const budget = parseItNumber(this.budgetText());
    if (income === null || budget === null || income < 0 || budget < 0) {
      this.monthError.set('Inserisci importi validi, zero o positivi.');
      return;
    }
    this.monthBusy.set(true);
    this.monthError.set('');
    try {
      await this.data.saveMonth(income, budget);
      this.capCut.set(null);
      this.monthSheetOpen.set(false);
    } catch (err) {
      this.monthError.set(errorMessage(err));
    } finally {
      this.monthBusy.set(false);
    }
  }

  // ---------- "Modifica" categories: monthly caps ----------

  protected readonly capsSheetOpen = signal(false);
  protected readonly capTexts = signal<Readonly<Record<string, string>>>({});
  protected readonly capsBusy = signal(false);
  protected readonly capsError = signal('');

  protected openCapsSheet(): void {
    const texts: Record<string, string> = {};
    for (const r of this.rows()) texts[r.id] = formatInputAmount(r.cap);
    this.capTexts.set(texts);
    this.capsError.set('');
    this.capsSheetOpen.set(true);
  }

  protected setCapText(id: string, text: string): void {
    this.capTexts.update((t) => ({ ...t, [id]: text }));
  }

  protected async saveCapsSheet(): Promise<void> {
    const changed = new Map<string, number>();
    for (const r of this.rows()) {
      const v = parseItNumber(this.capTexts()[r.id] ?? '');
      if (v === null || v < 0) {
        this.capsError.set(`Tetto non valido per ${r.label}.`);
        return;
      }
      if (v !== r.cap) changed.set(r.id, v);
    }
    if (changed.size === 0) {
      this.capsSheetOpen.set(false);
      return;
    }
    this.capsBusy.set(true);
    this.capsError.set('');
    try {
      await this.data.saveCaps(changed);
      this.capCut.set(null);
      this.capsSheetOpen.set(false);
    } catch (err) {
      this.capsError.set(errorMessage(err));
    } finally {
      this.capsBusy.set(false);
    }
  }
}
