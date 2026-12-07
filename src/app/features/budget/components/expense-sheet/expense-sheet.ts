import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { formatEuro, formatInputAmount, isoDay } from '../../../../shared/format';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { BudgetApi } from '../../data/budget-api';
import { ExpenseDto, ExpenseInput } from '../../data/budget.dto';
import { parseItNumber } from '../../data/budget-format';

/** A budget category the expense can go to. */
export interface ExpenseCategory {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
}

/** Chip value for "Senza categoria". */
const NONE = 'none';

/** The category picked last on this device, offered first next time (in memory: one session). */
let lastCategory: string | null = null;

/**
 * "Aggiungi spesa" / "Modifica spesa" (5.1): amount, budget category, day and an optional note. Saving a new expense
 * offers "Annulla" in a snackbar; an existing one can be deleted, again with "Annulla".
 */
@Component({
  selector: 'mu-expense-sheet',
  imports: [ActionHint, BottomSheet, Button, ChipSet, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="expense() ? 'Modifica spesa' : 'Aggiungi spesa'">
      <mu-text-field
        #amountField
        label="Importo"
        inputmode="decimal"
        prefix="€"
        placeholder="0,00"
        strong
        [error]="shownAmountError()"
        [(value)]="amountText"
        (blurred)="touched.set(true)"
      />

      <div class="group" role="group" aria-labelledby="expense-cat-label">
        <span class="mu-label-l mu-text-variant" id="expense-cat-label">Categoria</span>
        <mu-chip-set label="Categoria" wrap [options]="categoryOptions()" [(value)]="category" />
      </div>

      <mu-text-field
        label="Data"
        type="date"
        [error]="shownDayError()"
        [(value)]="day"
        (blurred)="touched.set(true)"
      />
      <mu-text-field label="Nota (facoltativa)" [placeholder]="notePlaceholder()" [maxlength]="200" [(value)]="note" />

      @if (error(); as err) {
        <span class="action-error" role="alert">{{ err }}</span>
      }
      <mu-action-hint #hint [text]="reason()" />

      <ng-container actions>
        @if (expense()) {
          <button mu-button="text" class="danger" icon="delete" [disabled]="busy()" (click)="remove()">Elimina</button>
        } @else {
          <button mu-button="text" (click)="open.set(false)">Annulla</button>
        }
        <button
          mu-button
          size="m"
          [reason]="reason()"
          [disabled]="busy()"
          [attr.aria-describedby]="hint.id"
          (blocked)="blocked(hint)"
          (click)="save()"
        >
          {{ expense() ? 'Salva' : 'Aggiungi' }}
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .group {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .danger {
      color: var(--mu-error);
      margin-inline-end: auto;
    }
    .action-error {
      display: block;
      font-size: 12px;
      color: var(--mu-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpenseSheet {
  private readonly data = inject(BudgetApi);
  private readonly snackbar = inject(Snackbar);
  private readonly amountField = viewChild<TextField>('amountField');

  readonly open = model(false);
  /** The expense to edit, or `null` to add one. Read when the sheet opens. */
  readonly expense = input<ExpenseDto | null>(null);
  /** The month's budget categories, in their order. */
  readonly categories = input<readonly ExpenseCategory[]>([]);
  /** Preselected category for a new expense (e.g. from a category's list). */
  readonly defaultCategory = input<string | null>(null);

  protected readonly amountText = signal('');
  protected readonly category = signal<string | null>(null);
  protected readonly day = signal(isoDay());
  protected readonly note = signal('');
  protected readonly touched = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly categoryOptions = computed<ChipOption<string>[]>(() => [
    ...this.categories().map((c) => ({ value: c.id, label: c.label, icon: c.icon })),
    { value: NONE, label: 'Senza categoria' },
  ]);

  private readonly amount = computed(() => parseItNumber(this.amountText()));
  private readonly amountError = computed(() => {
    const a = this.amount();
    if (!this.amountText().trim()) return 'Inserisci l’importo';
    return a === null || a <= 0 ? 'Inserisci un importo maggiore di zero' : '';
  });
  private readonly dayError = computed(() => {
    const d = this.day();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 'Scegli il giorno della spesa';
    return d > isoDay() ? 'La spesa non può essere nel futuro' : '';
  });
  /** Field errors appear once the person left the field or tried to save. */
  protected readonly shownAmountError = computed(() => (this.touched() && this.amountText().trim() ? this.amountError() : ''));
  protected readonly shownDayError = computed(() => (this.touched() ? this.dayError() : ''));

  /**
   * What is still missing, as the next thing to do. Invalid values (a zero amount, a future day) don't block the
   * button: pressing it shows the error on the field.
   */
  protected readonly reason = computed(() => {
    if (!this.amountText().trim()) return 'Inserisci l’importo';
    return this.category() === null ? 'Scegli una categoria' : '';
  });

  protected readonly notePlaceholder = computed(() => {
    const c = this.categories().find((x) => x.id === this.category());
    return c ? `Es. ${c.label}` : 'Es. Supermercato';
  });

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.reset());
    });
  }

  private reset(): void {
    const e = this.expense();
    const ids = new Set(this.categories().map((c) => c.id));
    const preferred = this.defaultCategory() ?? lastCategory;
    this.amountText.set(e ? formatInputAmount(e.amount) : '');
    this.category.set(e ? (e.budgetCategoryId ?? NONE) : preferred && (ids.has(preferred) || preferred === NONE) ? preferred : null);
    this.day.set(e?.day ?? isoDay());
    this.note.set(e?.description ?? '');
    this.touched.set(false);
    this.error.set('');
    // the amount keypad opens straight away for a new expense
    if (!e) setTimeout(() => this.amountField()?.focus(), 150);
  }

  protected blocked(hint: ActionHint): void {
    hint.flash();
    if (!this.amountText().trim()) this.amountField()?.focus();
  }

  private input(): ExpenseInput | null {
    this.touched.set(true);
    const amount = this.amount();
    if (this.amountError() || this.dayError() || amount === null || this.category() === null) return null;
    const categoryId = this.category() === NONE ? null : this.category();
    const label = this.categories().find((c) => c.id === categoryId)?.label ?? 'Spesa';
    return {
      amount: Math.round(amount * 100) / 100,
      budgetCategoryId: categoryId,
      day: this.day(),
      description: this.note().trim() || label,
    };
  }

  protected async save(): Promise<void> {
    const input = this.input();
    if (!input || this.busy()) return;
    const editing = this.expense();
    await this.run(async () => {
      lastCategory = input.budgetCategoryId ?? NONE;
      if (editing) {
        await this.data.updateExpense(editing.id, input);
        this.snackbar.show('Spesa aggiornata');
      } else {
        const created = await this.data.createExpense(input);
        this.snackbar.show(`Spesa di ${formatEuro(created.amount, { decimals: 'auto' })} registrata`, {
          action: 'Annulla',
          onAction: () => void this.data.deleteExpense(created.id).catch(() => this.snackbar.show('Non è stato possibile annullare')),
        });
      }
      this.open.set(false);
    });
  }

  protected async remove(): Promise<void> {
    const e = this.expense();
    if (!e || this.busy()) return;
    await this.run(async () => {
      await this.data.deleteExpense(e.id);
      this.open.set(false);
      const restore: ExpenseInput = {
        amount: e.amount,
        budgetCategoryId: e.budgetCategoryId,
        day: e.day,
        description: e.description,
      };
      this.snackbar.show('Spesa eliminata', {
        action: 'Annulla',
        onAction: () => void this.data.createExpense(restore).catch(() => this.snackbar.show('Non è stato possibile ripristinarla')),
      });
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
