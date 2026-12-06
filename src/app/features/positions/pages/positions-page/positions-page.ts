import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ChartSegment, Legend, LegendItem, StackedBar } from '../../../../shared/charts';
import { EuroPipe } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { Fab } from '../../../../shared/ui/fab/fab';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { HOLDING_PLATFORMS, HoldingPlatform } from '../../data/platforms.mock';
import { PLATFORM_TOTALS, PORTFOLIO_TOTAL, POSITIONS, Position } from '../../data/positions.mock';

interface PlatformGroup {
  platform: HoldingPlatform;
  total: number;
  positions: Position[];
}

/** Display order of the groups in the mockup. */
const GROUP_ORDER = ['kraken', 'trade-republic', 'revolut'];

/** 3.3 Posizioni — every position grouped by platform. */
@Component({
  selector: 'mu-positions-page',
  imports: [
    RouterLink,
    EuroPipe,
    TopAppBar,
    IconButton,
    Page,
    Card,
    StackedBar,
    Legend,
    ChipSet,
    SectionHeader,
    List,
    ListItem,
    Avatar,
    Fab,
    PlatformAvatar,
  ],
  templateUrl: './positions-page.html',
  styleUrl: './positions-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PositionsPage {
  protected readonly total = PORTFOLIO_TOTAL;
  protected readonly updated = signal('Aggiornato 2 giorni fa');
  protected readonly syncing = signal(false);

  protected readonly platformFilter = signal<string>('all');
  protected readonly platformOptions: ChipOption<string>[] = [
    { value: 'all', label: 'Tutte' },
    ...GROUP_ORDER.map((id) => ({ value: id, label: HOLDING_PLATFORMS.find((p) => p.id === id)!.name })),
  ];

  private readonly groups: PlatformGroup[] = GROUP_ORDER.map((id) => ({
    platform: HOLDING_PLATFORMS.find((p) => p.id === id)!,
    total: PLATFORM_TOTALS[id],
    positions: POSITIONS.filter((p) => p.platformId === id),
  }));

  protected readonly visibleGroups = computed(() => {
    const f = this.platformFilter();
    return f === 'all' ? this.groups : this.groups.filter((g) => g.platform.id === f);
  });

  /** Biggest platform first, as in the mockup bar. */
  private readonly byValue = [...this.groups].sort((a, b) => b.total - a.total);

  protected readonly segments: ChartSegment[] = this.byValue.map((g) => ({
    value: g.total,
    color: g.platform.color,
    label: g.platform.name,
  }));

  protected readonly legend: LegendItem[] = this.byValue.map((g) => ({ color: g.platform.color, label: g.platform.name }));

  /** Mock refresh of all connections. */
  protected sync(): void {
    if (this.syncing()) return;
    this.syncing.set(true);
    this.updated.set('Aggiornamento in corso…');
    setTimeout(() => {
      this.syncing.set(false);
      this.updated.set('Aggiornato ora');
    }, 900);
  }
}
