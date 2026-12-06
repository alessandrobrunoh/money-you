import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { DotTimeline, ProgressRing, TimelineItem } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  COMPLETED_MONTHS_BEFORE,
  MONTHLY_PLAN,
  MONTHLY_SECTIONS,
  MonthlyItemState,
  MonthlyPlanItem,
  PAST_MONTHS,
} from '../../data/monthly-plan.mock';

const ITEM_ICON: Record<MonthlyItemState, { icon: string; tone: 'success' | 'neutral' | 'warning' }> = {
  done: { icon: 'check', tone: 'success' },
  todo: { icon: 'radio_button_unchecked', tone: 'neutral' },
  paused: { icon: 'pause', tone: 'warning' },
};

/** 4.4 Piano di dicembre — checklist of the month; checking items updates totals, ring and timeline. */
@Component({
  selector: 'mu-monthly-plan-page',
  imports: [
    DotTimeline,
    ProgressRing,
    EuroPipe,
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

  protected readonly plan = MONTHLY_PLAN;
  protected readonly icons = ITEM_ICON;

  private readonly initialStates = new Map(
    MONTHLY_SECTIONS.flatMap((s) => s.items).map((i) => [i.id, i.state] as const),
  );

  /** Current state per item id. */
  protected readonly states = signal<Record<string, MonthlyItemState>>(Object.fromEntries(this.initialStates));

  private readonly items = MONTHLY_SECTIONS.flatMap((s) => s.items);

  protected readonly sections = MONTHLY_SECTIONS.map((s) => ({
    ...s,
    total: formatEuro(s.budget, { symbol: 'suffix' }),
  }));

  protected readonly planned = this.items.reduce((sum, i) => sum + i.amount, 0);
  protected readonly itemCount = this.items.length;

  protected readonly doneAmount = computed(() => {
    const st = this.states();
    return this.items.reduce((sum, i) => sum + (st[i.id] === 'done' ? i.amount : 0), 0);
  });
  protected readonly doneCount = computed(() => {
    const st = this.states();
    return this.items.filter((i) => st[i.id] === 'done').length;
  });
  protected readonly progress = computed(() => Math.round((this.doneAmount() / this.planned) * 100));

  protected readonly timeline = computed<TimelineItem[]>(() => [
    ...PAST_MONTHS,
    this.progress() >= 100
      ? { label: 'D', name: 'dicembre', state: 'done' }
      : { label: 'D', name: 'dicembre', state: 'current', progress: this.progress() },
  ]);
  protected readonly completedMonths = computed(
    () => COMPLETED_MONTHS_BEFORE + (this.progress() >= 100 ? 1 : 0),
  );

  protected readonly menuItems: MenuItem[] = [
    { value: '/plans', label: 'I miei piani', icon: 'flag' },
    { value: '/plans/targets', label: 'Target', icon: 'tune' },
    { value: '/plans/rebalance', label: 'Ribilancia', icon: 'balance' },
  ];

  protected isDone(item: MonthlyPlanItem): boolean {
    return this.states()[item.id] === 'done';
  }

  protected toggle(item: MonthlyPlanItem): void {
    this.states.update((st) => {
      const original = this.initialStates.get(item.id) ?? 'todo';
      const next: MonthlyItemState = st[item.id] === 'done' ? (original === 'done' ? 'todo' : original) : 'done';
      return { ...st, [item.id]: next };
    });
  }

  protected go(url: string): void {
    void this.router.navigateByUrl(url);
  }
}
