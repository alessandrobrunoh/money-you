import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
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
import { relativeTime } from '../../data/dates';
import { holdingGlyph, holdingSupporting } from '../../data/holdings';
import { NO_PLATFORM, PlatformMark, platformColor, platformMark } from '../../data/platforms';
import { PositionsApi } from '../../data/positions-api';

interface PositionRow {
  id: string;
  name: string;
  glyph: string;
  supporting: string;
  value: number;
}

interface PlatformGroup {
  id: string;
  name: string;
  color: string;
  mark: PlatformMark;
  total: number;
  positions: PositionRow[];
}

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
    Button,
    Callout,
  ],
  templateUrl: './positions-page.html',
  styleUrl: './positions-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PositionsPage {
  private readonly store = inject(PortfolioStore);
  private readonly positions = inject(PositionsApi);

  protected readonly canWrite = this.positions.canWrite;
  protected readonly syncing = signal(false);

  /** Groups by platform, biggest first; holdings keep the server order (by value). */
  private readonly groups = computed<PlatformGroup[]>(() => {
    const byId = new Map<string, PlatformGroup>();
    for (const h of this.store.holdings()) {
      const p = h.platform ?? NO_PLATFORM;
      let g = byId.get(p.id);
      if (!g) {
        g = { id: p.id, name: p.name, color: platformColor(p.color), mark: platformMark(p, true), total: 0, positions: [] };
        byId.set(p.id, g);
      }
      g.total += h.value;
      g.positions.push({ id: h.id, name: h.name, glyph: holdingGlyph(h), supporting: holdingSupporting(h), value: h.value });
    }
    return [...byId.values()]
      .map((g) => ({ ...g, total: Math.round(g.total * 100) / 100 }))
      .sort((a, b) => b.total - a.total);
  });

  protected readonly total = computed(() =>
    this.store.summary() ? this.store.totalValue() : this.groups().reduce((t, g) => t + g.total, 0),
  );

  /** "Aggiornato 2 giorni fa": the most recent sync among the connections, else the price date. */
  protected readonly updated = linkedSignal(() => {
    const times = [
      ...this.positions.activeConnections().map((c) => c.lastSyncAt),
      this.store.summary()?.pricesAsOf ?? null,
    ].filter((t): t is string => !!t);
    if (!times.length) return '';
    const latest = times.reduce((a, b) => (new Date(a) > new Date(b) ? a : b));
    const rel = relativeTime(latest);
    return rel === 'ora' ? 'Aggiornato ora' : `Aggiornato ${rel}`;
  });

  protected readonly platformFilter = signal<string>('all');
  protected readonly platformOptions = computed<ChipOption<string>[]>(() => [
    { value: 'all', label: 'Tutte' },
    ...this.groups().map((g) => ({ value: g.id, label: g.name })),
  ]);

  protected readonly visibleGroups = computed(() => {
    const f = this.platformFilter();
    return f === 'all' ? this.groups() : this.groups().filter((g) => g.id === f);
  });

  protected readonly segments = computed<ChartSegment[]>(() =>
    this.groups().map((g) => ({ value: g.total, color: g.color, label: g.name })),
  );

  protected readonly legend = computed<LegendItem[]>(() => this.groups().map((g) => ({ color: g.color, label: g.name })));

  protected readonly empty = computed(() => !this.store.loading() && !this.store.error() && this.groups().length === 0);
  protected readonly loadError = computed(() => {
    const err = this.store.error();
    return err && !this.store.summary() ? errorMessage(err) : null;
  });

  protected retry(): void {
    this.store.reload();
  }

  /** Refreshes every active connection and reloads the portfolio. */
  protected async sync(): Promise<void> {
    if (this.syncing()) return;
    this.syncing.set(true);
    this.updated.set('Aggiornamento in corso…');
    const failed = await this.positions.syncAll();
    this.syncing.set(false);
    if (failed) this.updated.set(`Aggiornamento non riuscito per ${failed === 1 ? '1 collegamento' : `${failed} collegamenti`}`);
  }
}
