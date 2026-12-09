import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { formatInputAmount } from '../../../../shared/format';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Chip } from '../../../../shared/ui/chip/chip';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { MenuItem } from '../../../../shared/ui/menu/menu';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Select } from '../../../../shared/ui/select/select';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { BudgetApi } from '../../data/budget-api';
import { CostFrequencyDto, CostGroup, DUE_MONTH_COUNT, RecurringCostDto, RecurringCostInput } from '../../data/budget.dto';
import { COST_GROUP_LABEL, FREQUENCY_LABEL, monthShort, parseItNumber } from '../../data/budget-format';

/** Groups offered in the form; loan instalments are created from the loan itself. */
const GROUP_OPTIONS: MenuItem<CostGroup>[] = (
  ['home', 'utilities', 'subscriptions', 'insurance', 'taxes', 'investing', 'other'] as CostGroup[]
).map((value) => ({ value, label: COST_GROUP_LABEL[value] }));

const FREQUENCY_OPTIONS: MenuItem<CostFrequencyDto>[] = (Object.keys(FREQUENCY_LABEL) as CostFrequencyDto[]).map((value) => ({
  value,
  label: FREQUENCY_LABEL[value],
}));

const MONTHS = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: monthShort(i + 1) }));

/** 5.2 "Nuovo costo" / edit sheet: creates, updates or deletes a recurring cost through the API. */
@Component({
  selector: 'mu-recurring-cost-sheet',
  imports: [BottomSheet, Button, Chip, List, ListItem, SectionHeader, Select, Switch, TextField],
  templateUrl: './recurring-cost-sheet.html',
  styleUrl: './recurring-cost-sheet.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecurringCostSheet {
  private readonly data = inject(BudgetApi);
  private readonly snackbar = inject(Snackbar);

  readonly open = model(false);
  /** The cost to edit, or `null` for a new one. Read when the sheet opens. */
  readonly cost = input<RecurringCostDto | null>(null);

  protected readonly groupOptions = GROUP_OPTIONS;
  protected readonly frequencyOptions = FREQUENCY_OPTIONS;
  protected readonly months = MONTHS;

  protected readonly label = signal('');
  protected readonly amount = signal('');
  protected readonly group = signal<CostGroup>('home');
  protected readonly frequency = signal<CostFrequencyDto>('monthly');
  protected readonly dueMonths = signal<ReadonlySet<number>>(new Set());
  protected readonly dueDay = signal('');
  protected readonly isEstimate = signal(false);
  protected readonly investmentRelated = signal(false);
  protected readonly active = signal(true);

  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** Field errors show after the first "Salva", then follow the fields live. */
  private readonly attempted = signal(false);

  private readonly fieldErrors = computed(() => {
    const amount = parseItNumber(this.amount());
    const dayText = this.dueDay().trim();
    const day = dayText ? parseItNumber(dayText) : null;
    const months = this.frequency() === 'monthly' ? 0 : this.dueMonths().size;
    return {
      label: this.label().trim() ? '' : 'Dai un nome al costo',
      amount: !this.amount().trim() ? 'Inserisci l’importo' : amount === null || amount < 0 ? 'Inserisci un importo valido' : '',
      day: dayText && (day === null || !Number.isInteger(day) || day < 1 || day > 31) ? 'Il giorno va da 1 a 31' : '',
      months: months !== this.neededMonths() ? `${this.monthsHint()}.` : '',
    };
  });
  protected readonly errors = computed(() =>
    this.attempted() ? this.fieldErrors() : { label: '', amount: '', day: '', months: '' },
  );

  protected readonly isEdit = computed(() => this.cost() !== null);
  protected readonly neededMonths = computed(() => DUE_MONTH_COUNT[this.frequency()]);
  protected readonly monthsHint = computed(() => {
    const n = this.neededMonths();
    return n === 1 ? 'Scegli il mese della scadenza' : `Scegli ${n} mesi di scadenza`;
  });

  constructor() {
    // Fill the form every time the sheet opens (after the `cost` input has been updated).
    effect(() => {
      if (this.open()) untracked(() => this.reset());
    });
  }

  /** Fill the form from the cost being edited, or defaults for a new one. */
  private reset(): void {
    const c = this.cost();
    this.label.set(c?.label ?? '');
    this.amount.set(c ? formatInputAmount(c.amount) : '');
    this.group.set(c && c.costGroup !== 'loans' ? c.costGroup : 'home');
    this.frequency.set(c?.frequency ?? 'monthly');
    this.dueMonths.set(new Set(c?.dueMonths ?? []));
    this.dueDay.set(c?.dueDay ? String(c.dueDay) : '');
    this.isEstimate.set(c?.isEstimate ?? false);
    this.investmentRelated.set(c?.investmentRelated ?? false);
    this.active.set(c?.active ?? true);
    this.error.set('');
    this.attempted.set(false);
  }

  protected toggleMonth(month: number, on: boolean): void {
    this.dueMonths.update((set) => {
      const next = new Set(set);
      if (on) next.add(month);
      else next.delete(month);
      return next;
    });
  }

  protected async save(): Promise<void> {
    const input = this.validate();
    if (!input) return;
    const c = this.cost();
    await this.run(async () => {
      if (c) await this.data.updateRecurring(c.id, input);
      else await this.data.createRecurring(input);
      this.open.set(false);
    });
  }

  /** Deletes straight away and offers "Annulla", like the row menu of the list. */
  protected async remove(): Promise<void> {
    const c = this.cost();
    if (!c || this.busy()) return;
    await this.run(async () => {
      const restore = await this.data.deleteRecurringWithUndo(c);
      this.open.set(false);
      this.snackbar.show(`«${c.label}» eliminato`, {
        action: 'Annulla',
        onAction: () => void restore().catch(() => this.snackbar.show('Non è stato possibile ripristinare il costo')),
      });
    });
  }

  private validate(): RecurringCostInput | null {
    this.attempted.set(true);
    this.error.set('');
    const label = this.label().trim();
    const amount = parseItNumber(this.amount());
    const dayText = this.dueDay().trim();
    const day = dayText ? parseItNumber(dayText) : null;
    const frequency = this.frequency();
    const dueMonths = frequency === 'monthly' ? [] : [...this.dueMonths()].sort((a, b) => a - b);
    if (Object.values(this.fieldErrors()).some(Boolean) || amount === null) return null;
    return {
      label,
      amount,
      costGroup: this.cost()?.costGroup === 'loans' ? 'loans' : this.group(),
      frequency,
      dueMonths,
      dueDay: day,
      isEstimate: this.isEstimate(),
      investmentRelated: this.investmentRelated(),
      active: this.active(),
    };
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
