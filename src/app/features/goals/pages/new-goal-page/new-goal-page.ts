import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ProgressBar } from '../../../../shared/charts';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconPicker, IconPickerOption } from '../../../../shared/ui/icon-picker/icon-picker';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { Slider } from '../../../../shared/ui/slider/slider';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { YearMonth, addMonths, parseAmount, planGoal, shortMonth } from '../../data/goal-plan';
import { GOAL_SOURCES, MOCK_TODAY } from '../../data/goals.mock';
import { GoalsStore } from '../../data/goals-store';

/** Icon choices; the picker draws them on flower, square, cookie, gem, circle, leaf (in order). */
const ICONS: (IconPickerOption & { shape: ShapeName })[] = [
  { value: 'flight', icon: 'flight', label: 'Viaggio', shape: 'flower' },
  { value: 'home', icon: 'home', label: 'Casa', shape: 'square' },
  { value: 'directions_car', icon: 'directions_car', label: 'Auto', shape: 'cookie' },
  { value: 'school', icon: 'school', label: 'Studio', shape: 'gem' },
  { value: 'laptop_mac', icon: 'laptop_mac', label: 'Tecnologia', shape: 'circle' },
  { value: 'redeem', icon: 'redeem', label: 'Regalo', shape: 'leaf' },
];

/** 6.2 Nuovo obiettivo — the summary callout recomputes from amount, deadline and monthly saving. */
@Component({
  selector: 'mu-new-goal-page',
  imports: [TopAppBar, Page, IconPicker, TextField, Menu, ChipSet, Card, Slider, ListIcon, ProgressBar, BottomActions, Button],
  templateUrl: './new-goal-page.html',
  styleUrl: './new-goal-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewGoalPage {
  private readonly store = inject(GoalsStore);
  private readonly router = inject(Router);

  protected readonly icons = ICONS;
  protected readonly icon = signal('flight');
  protected readonly name = signal('Giappone 2027');
  protected readonly amountText = signal('3.000 €');

  /** Deadline choices: every quarter for the next 3 years, plus "ago 2027" from the mockup. */
  protected readonly deadlines: MenuItem<string>[] = (() => {
    const today = { year: MOCK_TODAY.getFullYear(), month: MOCK_TODAY.getMonth() };
    const list: YearMonth[] = [];
    for (let n = 4; n <= 40; n += 3) list.push(addMonths(today, n));
    list.push({ year: 2027, month: 7 });
    return [...new Map(list.map((ym) => [ym.year * 12 + ym.month, ym])).values()]
      .sort((a, b) => a.year * 12 + a.month - (b.year * 12 + b.month))
      .map((ym) => ({ value: `${ym.year}-${ym.month}`, label: shortMonth(ym) }));
  })();
  protected readonly deadlineKey = signal('2027-7');
  protected readonly deadline = computed<YearMonth>(() => {
    const [year, month] = this.deadlineKey().split('-').map(Number);
    return { year: year!, month: month! };
  });
  protected readonly deadlineLabel = computed(() => shortMonth(this.deadline()));

  protected readonly sourceOptions: ChipOption<string>[] = GOAL_SOURCES.map((s) => ({ value: s, label: s }));
  protected readonly sources = signal<readonly string[]>(['Risparmio Revolut']);

  protected readonly monthly = signal(180);
  protected readonly euro = (v: number) => `${v} €`;

  protected readonly amount = computed(() => parseAmount(this.amountText()));
  protected readonly amountError = computed(() => {
    const a = this.amount();
    return a === null || a <= 0 ? 'Inserisci un importo valido' : null;
  });

  protected readonly plan = computed(() => planGoal(this.amount() ?? 0, this.monthly(), this.deadline()));
  protected readonly planTone = computed(() => (this.plan().onTime ? 'success' : 'warning'));
  protected readonly planColor = computed(() => (this.plan().onTime ? 'var(--mu-success)' : 'var(--mu-warning)'));

  protected readonly canCreate = computed(() => !this.amountError() && this.name().trim().length > 0);

  protected create(): void {
    if (!this.canCreate()) return;
    const plan = this.plan();
    this.store.add({
      name: this.name(),
      icon: this.icon(),
      shape: ICONS.find((i) => i.value === this.icon())?.shape ?? 'flower',
      target: this.amount()!,
      deadline: this.deadline(),
      sources: [...this.sources()],
      monthly: this.monthly(),
      arrival: plan.arrival,
      onTime: plan.onTime,
    });
    void this.router.navigate(['/goals']);
  }
}
