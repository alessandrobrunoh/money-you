import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ChartSegment, StackedBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe, formatEuro } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { COST_BUCKETS, COST_SECTIONS, COSTS_CONTEXT, CostBucket, MonthlyCost } from '../../data/investment-costs.mock';

const cents = (v: number) => formatEuro(v, { decimals: 2 });
const sumOf = (items: readonly MonthlyCost[]) => items.reduce((s, i) => s + i.amount, 0);

/** 5.5 Costi degli investimenti — "Costi mensili": subscriptions, investing costs and taxes per month. */
@Component({
  selector: 'mu-investment-costs-page',
  imports: [Button, Callout, Card, EuroPipe, List, ListIcon, ListItem, Page, PercentPipe, RouterLink, SectionHeader, StackedBar, TopAppBar],
  templateUrl: './investment-costs-page.html',
  styleUrl: './investment-costs-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvestmentCostsPage {
  protected readonly ctx = COSTS_CONTEXT;
  protected readonly cents = cents;

  protected readonly sections = COST_SECTIONS.map((s) => ({ ...s, total: sumOf(s.items) }));
  private readonly allItems = COST_SECTIONS.flatMap((s) => s.items);

  protected readonly total = computed(() => sumOf(this.allItems));
  protected readonly yearly = computed(() => this.total() * 12);
  protected readonly contributionPct = computed(() => (this.total() / this.ctx.monthlyContribution) * 100);

  protected readonly buckets = computed<(CostBucket & { amount: number })[]>(() =>
    COST_BUCKETS.map((b) => ({ ...b, amount: sumOf(this.allItems.filter((i) => i.bucket === b.id)) })),
  );
  protected readonly segments = computed<ChartSegment[]>(() =>
    this.buckets().map((b) => ({ value: b.amount, color: b.color, label: b.label })),
  );

  /** Rarely used subscriptions the agent suggests cutting. */
  protected readonly rarelyUsedTotal = sumOf(this.allItems.filter((i) => (COSTS_CONTEXT.rarelyUsed as readonly string[]).includes(i.id)));
}
