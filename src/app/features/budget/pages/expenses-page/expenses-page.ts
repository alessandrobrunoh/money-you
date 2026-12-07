import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { EuroPipe, formatDay, formatEuro } from '../../../../shared/format';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { Fab } from '../../../../shared/ui/fab/fab';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { ExpenseCategory, ExpenseSheet } from '../../components/expense-sheet/expense-sheet';
import { BudgetApi } from '../../data/budget-api';
import { ExpenseDto } from '../../data/budget.dto';
import { monthNameOf } from '../../data/budget-format';

/** Filter chip value: every expense, or those without a category. */
const ALL = 'all';
const NONE = 'none';

interface DayGroup {
  readonly day: string;
  readonly title: string;
  readonly total: number;
  readonly rows: readonly { expense: ExpenseDto; category: string; icon: string; source: string }[];
}

const SOURCE_NOTE: Record<ExpenseDto['source'], string> = { manual: '', sync: ' · dal conto', import: ' · importata' };

/** 5.7 Spese del mese — this month's expenses by day, filterable by category; tap one to edit or delete it. */
@Component({
  selector: 'mu-expenses-page',
  imports: [EuroPipe, ChipSet, ErrorState, ExpenseSheet, Fab, List, ListIcon, ListItem, Page, SectionHeader, TopAppBar],
  template: `
    <mu-top-app-bar [title]="'Spese di ' + monthName()" backLink="/budget" />

    <mu-page>
      <mu-chip-set label="Categoria" bleed [options]="filterOptions()" [(value)]="filter" />

      @if (data.expensesError(); as err) {
        <mu-error-state layout="inline" [error]="err" title="Spese non disponibili" (retry)="data.reloadExpenses()" />
      }

      <mu-section-header
        [title]="filterLabel()"
        [trailing]="total() | euro: { decimals: 2 }"
        [subtitle]="countLabel()"
      />

      @for (g of groups(); track g.day) {
        <mu-section-header [level]="3" [title]="g.title" [trailing]="g.total | euro: { decimals: 2 }" />
        <mu-list>
          @for (r of g.rows; track r.expense.id) {
            <button
              mu-list-item
              type="button"
              [headline]="r.expense.description"
              [supporting]="r.category + r.source"
              [value]="r.expense.amount | euro: { decimals: 2 }"
              [attr.aria-label]="'Modifica ' + r.expense.description"
              (click)="edit(r.expense)"
            >
              <mu-list-icon leading [icon]="r.icon" />
            </button>
          }
        </mu-list>
      } @empty {
        @if (data.expensesLoaded()) {
          <div class="empty" role="status">
            <span class="mu-title-m">Nessuna spesa</span>
            <span class="mu-body-m mu-text-variant">
              {{ filter() === all ? 'Questo mese non hai ancora registrato spese.' : 'Nessuna spesa in questa categoria.' }}
              Usa «Aggiungi spesa» per segnarne una.
            </span>
          </div>
        }
      }
    </mu-page>

    @if (canEdit()) {
      <button mu-fab icon="add" label="Aggiungi spesa" float="above-nav" (click)="add()"></button>
    }
    <mu-expense-sheet
      [(open)]="sheetOpen"
      [expense]="editing()"
      [categories]="categories()"
      [defaultCategory]="filter() === all ? null : filter()"
    />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
    }
    .empty {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 24px 8px;
      text-align: center;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpensesPage {
  protected readonly data = inject(BudgetApi);

  constructor() {
    this.data.use('budget', 'expenses');
  }

  /** `?category=` (a category id or `none`) preselects the filter. */
  readonly category = input<string>();

  protected readonly all = ALL;
  protected readonly canEdit = this.data.canEdit;
  protected readonly monthName = computed(() => monthNameOf(this.data.month));

  protected readonly categories = computed<ExpenseCategory[]>(() =>
    (this.data.budget()?.categories ?? []).map((c) => ({ id: c.id, label: c.label, icon: c.icon })),
  );
  private readonly byId = computed(() => new Map(this.categories().map((c) => [c.id, c])));

  protected readonly filter = linkedSignal<string>(() => this.category() || ALL);
  protected readonly filterOptions = computed<ChipOption<string>[]>(() => [
    { value: ALL, label: 'Tutte' },
    ...this.categories().map((c) => ({ value: c.id, label: c.label, icon: c.icon })),
    { value: NONE, label: 'Senza categoria' },
  ]);
  protected readonly filterLabel = computed(() => {
    const f = this.filter();
    if (f === ALL) return 'Tutte le spese';
    return f === NONE ? 'Senza categoria' : (this.byId().get(f)?.label ?? 'Categoria');
  });

  private readonly shown = computed(() => {
    const f = this.filter();
    return this.data.expenses().filter((e) => f === ALL || (f === NONE ? !e.budgetCategoryId : e.budgetCategoryId === f));
  });
  protected readonly total = computed(() => this.shown().reduce((s, e) => s + e.amount, 0));
  protected readonly countLabel = computed(() => {
    const n = this.shown().length;
    const cap = this.data.budget()?.categories.find((c) => c.id === this.filter())?.cap;
    const count = n === 1 ? '1 spesa' : `${n} spese`;
    return cap ? `${count} · tetto ${formatEuro(cap)}` : count;
  });

  protected readonly groups = computed<DayGroup[]>(() => {
    const out = new Map<string, DayGroup['rows'][number][]>();
    for (const e of this.shown()) {
      const c = e.budgetCategoryId ? this.byId().get(e.budgetCategoryId) : undefined;
      const row = { expense: e, category: c?.label ?? 'Senza categoria', icon: c?.icon ?? 'receipt_long', source: SOURCE_NOTE[e.source] };
      out.set(e.day, [...(out.get(e.day) ?? []), row]);
    }
    return [...out].map(([day, rows]) => ({
      day,
      title: formatDay(day, { weekday: true }),
      total: rows.reduce((s, r) => s + r.expense.amount, 0),
      rows,
    }));
  });

  protected readonly sheetOpen = signal(false);
  protected readonly editing = signal<ExpenseDto | null>(null);

  protected add(): void {
    this.editing.set(null);
    this.sheetOpen.set(true);
  }

  protected edit(e: ExpenseDto): void {
    if (!this.canEdit()) return;
    this.editing.set(e);
    this.sheetOpen.set(true);
  }
}
