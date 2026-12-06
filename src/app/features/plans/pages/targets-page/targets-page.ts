import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { CategoryId } from '../../../../core/models/finance';
import { DonutChart } from '../../../../shared/charts';
import { formatNumber, formatPercent } from '../../../../shared/format';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { Page } from '../../../../shared/ui/page/page';
import { Shape } from '../../../../shared/ui/shape/shape';
import { Slider } from '../../../../shared/ui/slider/slider';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlanLegend, PlanLegendItem } from '../../components/plan-legend/plan-legend';
import { TARGET_GROUPS, TARGET_TOLERANCE, TargetItem } from '../../data/targets.mock';

/** Percent with decimals only when needed: 38 → "38%", 0.6 → "0,6%". */
function pctLabel(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return formatPercent(rounded, { decimals: Number.isInteger(rounded) ? 0 : 1 });
}

/** 4.5 Target — per-instrument target sliders; the donut, group totals and the store update live. */
@Component({
  selector: 'mu-targets-page',
  imports: [
    RouterLink,
    DonutChart,
    BottomActions,
    Button,
    Card,
    IconButton,
    Page,
    Shape,
    Slider,
    TopAppBar,
    PlanLegend,
  ],
  templateUrl: './targets-page.html',
  styleUrl: './targets-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TargetsPage {
  private readonly store = inject(PortfolioStore);
  private readonly router = inject(Router);

  private readonly initialValues = Object.fromEntries(
    TARGET_GROUPS.flatMap((g) => g.items).map((i) => [i.id, i.value]),
  );

  /** Slider values by item id. */
  protected readonly values = signal<Record<string, number>>({ ...this.initialValues });
  protected readonly tolerance = signal(TARGET_TOLERANCE.value);
  protected readonly toleranceConfig = TARGET_TOLERANCE;

  protected readonly groups = TARGET_GROUPS.map((g) => {
    const cat = this.store.category(g.category);
    return {
      ...g,
      label: g.label ?? cat?.label ?? g.category,
      color: cat?.color ?? 'var(--mu-primary)',
      items: g.items.map((i) => ({ ...i, format: (v: number) => this.itemLabel(i, v) })),
    };
  });

  /** Portfolio percent per category from the sliders. */
  protected readonly groupPct = computed(() => {
    const v = this.values();
    const out = {} as Record<CategoryId, number>;
    for (const g of this.groups) {
      out[g.category] = g.items.reduce((sum, i) => sum + this.itemPct(i, v[i.id]), 0);
    }
    return out;
  });

  protected readonly total = computed(() =>
    Math.round(Object.values(this.groupPct()).reduce((a, b) => a + b, 0) * 10) / 10,
  );
  protected readonly balanced = computed(() => Math.abs(this.total() - 100) < 0.05);

  protected readonly segments = computed(() =>
    this.groups.map((g) => ({ value: this.groupPct()[g.category], color: g.color, label: g.label })),
  );

  protected readonly legend = computed<PlanLegendItem[]>(() =>
    this.groups.map((g) => ({
      label: g.label,
      value: pctLabel(this.groupPct()[g.category]),
      color: g.color,
    })),
  );

  protected readonly pctLabel = pctLabel;
  protected readonly toleranceLabel = (v: number) => `± ${formatNumber(v, { decimals: Number.isInteger(v) ? 0 : 1 })} pt`;

  protected itemLabel(item: TargetItem, value: number): string {
    return item.unit === 'months' ? `${value} m` : pctLabel(value);
  }

  protected setValue(id: string, value: number): void {
    this.values.update((v) => ({ ...v, [id]: value }));
  }

  protected reset(): void {
    this.values.set({ ...this.initialValues });
    this.tolerance.set(TARGET_TOLERANCE.value);
  }

  protected save(): void {
    if (!this.balanced()) return;
    const pct = this.groupPct();
    this.store.categories.update((cats) =>
      cats.map((c) => (c.id in pct ? { ...c, targetPct: Math.round(pct[c.id] * 10) / 10 } : c)),
    );
    void this.router.navigateByUrl('/plans');
  }

  private itemPct(item: TargetItem, value: number): number {
    return item.unit === 'months' ? value * (item.pctPerUnit ?? 0) : value;
  }
}
