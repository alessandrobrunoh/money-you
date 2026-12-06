import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { AssetCategory, CategoryId } from '../../../../core/models/finance';
import { ChartSegment, DonutChart, ProgressBar } from '../../../../shared/charts';
import { formatEuro, formatPercent, formatPoints, FORMAT_PIPES } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { CATEGORY_DETAILS } from '../../data/allocation-detail.mock';

/** Drift (in points) from which a category counts as out of target. */
const TOLERANCE = 2;

/** 2.2 Dettaglio allocazione — one asset category: weight vs target, positions, costs, other categories. */
@Component({
  selector: 'mu-allocation-detail-page',
  imports: [
    Badge,
    Button,
    Callout,
    Card,
    ChipSet,
    DonutChart,
    FORMAT_PIPES,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Menu,
    Page,
    ProgressBar,
    RouterLink,
    SectionHeader,
    StatGrid,
    StatTile,
    TopAppBar,
  ],
  templateUrl: './allocation-detail-page.html',
  styleUrl: './allocation-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AllocationDetailPage {
  private readonly portfolio = inject(PortfolioStore);
  private readonly router = inject(Router);

  /** Route param `:category` (component input binding). */
  readonly category = input<string>('liquidita');

  protected readonly cat = computed<AssetCategory>(
    () => this.portfolio.category(this.category()) ?? this.portfolio.categories()[0],
  );
  protected readonly detail = computed(() => CATEGORY_DETAILS[this.cat().id]);

  protected readonly chips = computed<ChipOption<CategoryId>[]>(() =>
    this.portfolio.categories().map((c) => ({ value: c.id, label: c.label })),
  );

  protected readonly menuItems: MenuItem<string>[] = [
    { value: '/plans/targets', label: 'Modifica target', icon: 'tune' },
    { value: '/plans/rebalance', label: 'Ribilancia', icon: 'balance' },
    { value: '/positions', label: 'Tutte le posizioni', icon: 'account_balance_wallet' },
  ];

  /** Target value in euro (floor, as in the mockup: 37,6% of € 12.480,35 → € 4.692). */
  protected readonly targetValue = computed(() =>
    Math.floor((this.portfolio.totalValue() * this.cat().targetPct) / 100),
  );
  protected readonly gap = computed(() => this.cat().value - this.targetValue());
  protected readonly driftPts = computed(() => round1(this.cat().actualPct - this.cat().targetPct));

  protected readonly gapLabel = computed(() => {
    const g = this.gap();
    if (g === 0) return 'in target';
    return g < 0 ? `mancano ${formatEuro(-g)}` : `in eccesso ${formatEuro(g)}`;
  });

  /** Scale of the "Attuale vs target" bar: 20% headroom above the larger of actual / target. */
  protected readonly compareMax = computed(() => Math.max(1, Math.round(Math.max(this.cat().actualPct, this.cat().targetPct) * 1.2)));

  protected readonly segments = computed<ChartSegment[]>(() =>
    this.detail().positions.map((p) => ({ value: p.weightPct, color: p.color, label: p.name })),
  );

  protected readonly costsTotal = computed(() => this.detail().costs.reduce((s, c) => s + c.amount, 0));
  protected readonly net = computed(() => round2(this.detail().grossIncome - this.costsTotal()));
  protected readonly netPct = computed(() => (this.net() / this.cat().value) * 100);

  protected readonly others = computed(() =>
    this.portfolio
      .categories()
      .filter((c) => c.id !== this.cat().id)
      .map((c) => {
        const d = round1(c.actualPct - c.targetPct);
        return {
          id: c.id,
          label: c.label,
          color: c.color,
          supporting: `${formatPercent(c.actualPct)} · ${formatEuro(c.value)}`,
          delta: formatPoints(d),
          off: Math.abs(d) >= TOLERANCE,
        };
      }),
  );

  private readonly applied = signal<ReadonlySet<CategoryId>>(new Set());
  protected readonly isApplied = computed(() => this.applied().has(this.cat().id));

  constructor() {
    // Keep the selected chip visible when the page opens on a category at the end of the row.
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterRenderEffect(() => {
      this.cat();
      host.nativeElement
        .querySelector('mu-chip-set [aria-checked="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  protected selectCategory(id: CategoryId): void {
    if (id !== this.cat().id) {
      void this.router.navigate(['/home/allocation', id], { replaceUrl: true });
    }
  }

  protected applySuggestion(): void {
    this.applied.update((s) => new Set(s).add(this.cat().id));
  }

  protected openMenuItem(item: MenuItem<string>): void {
    void this.router.navigateByUrl(item.value);
  }
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
