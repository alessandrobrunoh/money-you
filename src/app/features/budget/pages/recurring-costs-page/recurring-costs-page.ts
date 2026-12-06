import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ChartSegment, Legend, LegendItem, StackedBar } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  NEXT_BIG_COST,
  RECURRING_GROUPS,
  RECURRING_MIX_COLORS,
  RECURRING_TOTALS_ALL,
  RecurringCost,
  RecurringFilter,
  RecurringGroup,
} from '../../data/recurring-costs.mock';

interface GroupView {
  readonly group: RecurringGroup;
  readonly items: readonly RecurringCost[];
  readonly badge: string;
  /** Monthly-equivalent total, for the "Dove vanno" bar. */
  readonly monthly: number;
}

const sum = (items: readonly RecurringCost[], f: RecurringCost['frequency']) =>
  items.filter((i) => i.frequency === f).reduce((s, i) => s + i.amount, 0);

/** 5.2 Costi ricorrenti — monthly / yearly recurring costs grouped by kind. */
@Component({
  selector: 'mu-recurring-costs-page',
  imports: [
    ButtonGroup,
    Callout,
    Card,
    EuroPipe,
    Fab,
    Legend,
    List,
    ListIcon,
    ListItem,
    Page,
    RouterLink,
    SectionHeader,
    StackedBar,
    TopAppBar,
  ],
  templateUrl: './recurring-costs-page.html',
  styleUrl: './recurring-costs-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecurringCostsPage {
  protected readonly filterOptions: ButtonGroupOption<RecurringFilter>[] = [
    { value: 'monthly', label: 'Mensili' },
    { value: 'yearly', label: 'Annuali' },
    { value: 'all', label: 'Tutti' },
  ];
  protected readonly filter = signal<RecurringFilter>('all');
  protected readonly nextCost = NEXT_BIG_COST;

  protected readonly groups = computed<GroupView[]>(() => {
    const f = this.filter();
    return RECURRING_GROUPS.map((group) => {
      const items = f === 'all' ? group.items : group.items.filter((i) => i.frequency === f);
      let badge: string;
      let monthly: number;
      if (f === 'all') {
        const { amount, per } = group.summary;
        badge = `${formatEuro(amount)}/${per}`;
        monthly = per === 'mese' ? amount : amount / 12;
      } else if (f === 'monthly') {
        monthly = sum(items, 'monthly');
        badge = `${formatEuro(monthly)}/mese`;
      } else {
        const yearly = sum(items, 'yearly');
        monthly = yearly / 12;
        badge = `${formatEuro(yearly)}/anno`;
      }
      return { group, items, badge, monthly };
    }).filter((g) => g.items.length > 0);
  });

  protected readonly totals = computed(() => {
    const f = this.filter();
    if (f === 'all') return RECURRING_TOTALS_ALL;
    const all = RECURRING_GROUPS.flatMap((g) => g.items);
    if (f === 'monthly') {
      const monthly = sum(all, 'monthly');
      return { monthly, yearly: monthly * 12 };
    }
    const yearly = sum(all, 'yearly');
    return { monthly: Math.round(yearly / 12), yearly };
  });

  protected readonly mix = computed<ChartSegment[]>(() =>
    this.groups().map((g) => ({ value: g.monthly, color: RECURRING_MIX_COLORS[g.group.id], label: g.group.title })),
  );
  protected readonly legend = computed<LegendItem[]>(() =>
    this.groups().map((g) => ({ color: RECURRING_MIX_COLORS[g.group.id], label: g.group.title })),
  );

  protected amountLabel(item: RecurringCost): string {
    return item.frequency === 'yearly' ? `${formatEuro(item.amount)}/a` : formatEuro(item.amount);
  }
}
