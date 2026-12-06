import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EuroPipe } from '../../../../shared/format';
import { Fab } from '../../../../shared/ui/fab/fab';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { GoalCard } from '../../components/goal-card/goal-card';
import { goalProgress } from '../../data/goal-format';
import { GoalsStore } from '../../data/goals-store';

type GoalSort = 'default' | 'progress' | 'remaining';

/** 6.1 Obiettivi — family goals with summary tiles; cards open 6.3, the FAB opens 6.2. */
@Component({
  selector: 'mu-goals-page',
  imports: [RouterLink, TopAppBar, Page, StatGrid, StatTile, GoalCard, Fab, IconButton, Menu, EuroPipe],
  templateUrl: './goals-page.html',
  styleUrl: './goals-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoalsPage {
  protected readonly store = inject(GoalsStore);

  protected readonly sort = signal<GoalSort>('default');
  protected readonly sortItems: MenuItem<GoalSort>[] = [
    { value: 'default', label: 'Ordine predefinito', icon: 'flag' },
    { value: 'progress', label: 'Più vicini al traguardo', icon: 'trending_up' },
    { value: 'remaining', label: 'Meno soldi mancanti', icon: 'savings' },
  ];

  protected readonly goals = computed(() => {
    const list = [...this.store.goals()];
    switch (this.sort()) {
      case 'progress':
        return list.sort((a, b) => goalProgress(b) - goalProgress(a));
      case 'remaining':
        return list.sort((a, b) => a.target - a.saved - (b.target - b.saved));
      default:
        return list;
    }
  });
}
