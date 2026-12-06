import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { ProgressBar, ProgressRing } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { BUDGET_CATEGORIES, BUDGET_MONTH, BudgetCategory, CAP_REDUCTION_SHARE } from '../../data/budget.mock';

type CategoryState = 'ok' | 'warning' | 'over';

interface CategoryRow extends BudgetCategory {
  readonly state: CategoryState;
  readonly pct: number;
}

/** Spending at or above this share of the cap is flagged in warning colour. */
const WARNING_RATIO = 0.75;

/** 5.1 Budget mensile — "Budget di dicembre": what is left to spend, month summary, category caps. */
@Component({
  selector: 'mu-budget-page',
  imports: [
    Amount,
    Button,
    Callout,
    Card,
    EuroPipe,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Page,
    ProgressBar,
    ProgressRing,
    SectionHeader,
    TopAppBar,
  ],
  templateUrl: './budget-page.html',
  styleUrl: './budget-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetPage {
  protected readonly month = BUDGET_MONTH;

  /** Current caps (the "Riduci tetti" action lowers them). */
  protected readonly categories = signal<readonly BudgetCategory[]>(BUDGET_CATEGORIES);
  /** € removed from the variable budget by "Riduci tetti" (0 = original caps). */
  protected readonly capCut = signal(0);

  protected readonly variableBudget = computed(() => this.month.variableBudget - this.capCut());
  protected readonly spent = computed(() => this.categories().reduce((sum, c) => sum + c.spent, 0));
  protected readonly remaining = computed(() => Math.max(0, this.variableBudget() - this.spent()));
  protected readonly spentPct = computed(() => (this.spent() / this.variableBudget()) * 100);
  protected readonly savings = computed(() => this.month.income - this.month.fixedCosts - this.variableBudget());

  protected readonly rows = computed<CategoryRow[]>(() =>
    this.categories().map((c) => {
      const ratio = c.spent / c.cap;
      const state: CategoryState = ratio > 1 ? 'over' : ratio >= WARNING_RATIO ? 'warning' : 'ok';
      return { ...c, state, pct: Math.min(100, ratio * 100) };
    }),
  );
  protected readonly overCategory = computed(() => this.rows().find((r) => r.state === 'over'));

  protected readonly alertText = computed(() => {
    const over = this.overCategory();
    if (this.capCut() > 0) {
      return `Tetti ridotti di ${formatEuro(this.capCut())}: a fine mese restano ${formatEuro(this.savings())} da investire.`;
    }
    if (!over) return '';
    const excess = formatEuro(over.spent - over.cap);
    const tail = this.savings() <= 0 ? 'a fine mese non resta nulla da investire.' : `restano solo ${formatEuro(this.savings())} da investire.`;
    return `${over.label} ha già superato il tetto di ${excess}. Se continui così, ${tail}`;
  });

  protected readonly barColor: Record<CategoryState, string> = {
    ok: 'var(--mu-primary)',
    warning: 'var(--mu-warning)',
    over: 'var(--mu-error)',
  };

  protected readonly categoryIconTone = (state: CategoryState) => (state === 'over' ? 'error' : 'secondary');

  /** Gives back part of the unused headroom of every category that is still under its cap. */
  protected reduceCaps(): void {
    let cut = 0;
    const next = BUDGET_CATEGORIES.map((c) => {
      if (c.spent >= c.cap) return c;
      const delta = Math.floor(((c.cap - c.spent) * CAP_REDUCTION_SHARE) / 10) * 10;
      cut += delta;
      return { ...c, cap: c.cap - delta };
    });
    this.categories.set(next);
    this.capCut.set(cut);
  }

  protected resetCaps(): void {
    this.categories.set(BUDGET_CATEGORIES);
    this.capCut.set(0);
  }
}
