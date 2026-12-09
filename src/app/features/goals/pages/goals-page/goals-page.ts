import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { Callout } from '../../../../shared/ui/callout/callout';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { Fab } from '../../../../shared/ui/fab/fab';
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
import { GoalCard } from '../../components/goal-card/goal-card';
import { goalProgress } from '../../data/goal-format';
import { GoalsStore } from '../../data/goals-store';

type GoalSort = 'default' | 'progress' | 'remaining';

/** 6.1 Obiettivi — goals of every visible household account with summary tiles; cards open 6.3, the FAB opens 6.2. */
@Component({
  selector: 'mu-goals-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    StatGrid,
    StatTile,
    GoalCard,
    Fab,
    IconButton,
    Menu,
    Callout,
    ErrorState,
    EuroPipe,
    List,
    ListIcon,
    ListItem,
    SectionHeader,
  ],
  templateUrl: './goals-page.html',
  styleUrl: './goals-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoalsPage {
  protected readonly store = inject(GoalsStore);
  private readonly session = inject(SessionService);

  /** "Di tutta la famiglia · 4 conti": unlike the other tabs, goals are not limited to the active account (G5). */
  protected readonly subtitle = computed(() => {
    const n = this.store.accountCount();
    return n === 1 ? 'Di tutta la famiglia · 1 conto' : `Di tutta la famiglia · ${n} conti`;
  });
  /** New goals go on the active account. */
  protected readonly canCreate = computed(() => this.session.can('goals.edit'));

  protected readonly sort = signal<GoalSort>('default');
  protected readonly sortItems: MenuItem<GoalSort>[] = [
    { value: 'default', label: 'Ordine predefinito', icon: 'flag' },
    { value: 'progress', label: 'Più vicini al traguardo', icon: 'trending_up' },
    { value: 'remaining', label: 'Meno soldi mancanti', icon: 'savings' },
  ];

  /** "Personale: 5.494 € accantonati su 12.481 €", with what is still free for other goals. */
  protected readonly allocation = computed(() =>
    this.store.allocation().map((a) => ({
      accountId: a.accountId,
      accountName: a.accountName,
      over: a.over,
      text:
        a.wealth === null
          ? `${formatEuro(a.earmarked)} accantonati`
          : a.over
            ? `${formatEuro(a.earmarked)} accantonati, il conto vale ${formatEuro(a.wealth)}`
            : `${formatEuro(a.earmarked)} accantonati su ${formatEuro(a.wealth)}`,
      free: a.free === null ? '' : formatEuro(a.free),
    })),
  );
  /** Names of the accounts whose goals went over the patrimonio, as one phrase ("Personale e Conto Ethan"). */
  protected readonly overAccounts = computed(() => {
    const names = this.store.allocation().filter((a) => a.over).map((a) => `«${a.accountName}»`);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : (names[0] ?? '');
  });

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
