import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LineChart, LineSeries, ProgressRing, ReferenceLine } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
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
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { GOAL_TONE_COLOR, formatGoalPct, goalProgress } from '../../data/goal-format';
import { GoalsStore } from '../../data/goals-store';

/** 6.3 Dettaglio obiettivo — ring, tiles, projection scenarios and advice for any goal of 6.1. */
@Component({
  selector: 'mu-goal-detail-page',
  imports: [
    RouterLink, TopAppBar, Page, Card, ProgressRing, ListIcon, Badge, StatGrid, StatTile, LineChart, List, ListItem,
    Callout, BottomActions, Button, IconButton, Menu, BottomSheet, ChipSet, EuroPipe,
  ],
  templateUrl: './goal-detail-page.html',
  styleUrl: './goal-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoalDetailPage {
  private readonly store = inject(GoalsStore);
  private readonly router = inject(Router);

  /** Route param `:id`. */
  readonly id = input<string>();

  protected readonly goal = computed(() => this.store.byId(this.id()));
  protected readonly color = computed(() => GOAL_TONE_COLOR[this.goal()?.tone ?? 'primary']);
  protected readonly progress = computed(() => {
    const g = this.goal();
    return g ? goalProgress(g) : 0;
  });
  protected readonly pct = computed(() => {
    const g = this.goal();
    return g ? formatGoalPct(g) : '';
  });
  protected readonly missing = computed(() => {
    const g = this.goal();
    return g ? Math.max(0, g.target - g.saved) : 0;
  });
  protected readonly projectionSub = computed(() => {
    const g = this.goal();
    if (!g) return '';
    const target = `obiettivo ${formatEuro(g.target, { symbol: 'suffix' })}`;
    return g.monthly > 0 ? `${g.monthly} €/mese · ${target}` : target;
  });

  protected readonly series = computed<LineSeries[]>(() =>
    (this.goal()?.scenarios ?? []).map((s, i) =>
      i === 0
        ? { values: s.values, color: s.color, area: true, endDot: true, label: s.label }
        : { values: s.values, color: s.color, width: 2, dashed: s.dashed ?? true, label: s.label },
    ),
  );
  protected readonly references = computed<ReferenceLine[]>(() => {
    const g = this.goal();
    return g ? [{ value: g.target, color: 'var(--mu-success)' }] : [];
  });
  /** Leaves room above the goal line for the end dot, as in the mockup (0 → 124px, goal → 10px). */
  protected readonly chartMax = computed(() => (this.goal()?.target ?? 0) * 1.035);

  protected readonly menuItems: MenuItem<'delete'>[] = [{ value: 'delete', label: 'Elimina obiettivo', icon: 'delete', danger: true }];

  protected readonly addOpen = signal(false);
  protected readonly addAmount = signal(100);
  protected readonly addOptions: ChipOption<number>[] = [50, 100, 180, 500].map((v) => ({ value: v, label: formatEuro(v) }));

  protected confirmAdd(): void {
    const g = this.goal();
    if (g) this.store.addMoney(g.id, this.addAmount());
    this.addOpen.set(false);
  }

  protected onMenu(action: 'delete'): void {
    const g = this.goal();
    if (action === 'delete' && g) {
      this.store.remove(g.id);
      void this.router.navigate(['/goals']);
    }
  }
}
