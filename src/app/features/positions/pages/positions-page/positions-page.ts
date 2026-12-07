import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { ChartSegment, Legend, LegendItem, StackedBar } from '../../../../shared/charts';
import { HoldingDto } from '../../../../core/data/portfolio.models';
import { EuroPipe, formatEuro, formatPercent } from '../../../../shared/format';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { MuTextTone, signTone } from '../../../../shared/ui/tone/tone';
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
import { AddSheet } from '../../components/add-sheet/add-sheet';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { relativeTime } from '../../data/dates';
import { holdingGlyph, holdingSupporting } from '../../data/holdings';
import { NO_PLATFORM, PlatformMark, platformColor, platformMark } from '../../data/platforms';
import { PositionsApi } from '../../data/positions-api';

type GroupBy = 'platform' | 'category';

interface PositionRow {
  id: string;
  name: string;
  glyph: string;
  supporting: string;
  value: number;
  /** "+€ 532 · +10,9%" since purchase (securities only). */
  gainText: string;
  gainTone: MuTextTone;
}

interface PlatformGroup {
  id: string;
  name: string;
  color: string;
  mark: PlatformMark;
  total: number;
  positions: PositionRow[];
  /** The platform has an active connection (the header links to Collegamenti). */
  connected?: boolean;
}

/** 3.3 Posizioni — every position with its gain, grouped by platform or by category. */
@Component({
  selector: 'mu-positions-page',
  imports: [
    NgTemplateOutlet,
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
    AddSheet,
    ButtonGroup,
    ListIcon,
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
  /** "Cosa vuoi aggiungere?" behind the FAB. */
  protected readonly addOpen = signal(false);

  /** "Raggruppa per": platform (where the money is) or category (what it is). */
  protected readonly groupBy = signal<GroupBy>('platform');
  protected readonly groupOptions: ButtonGroupOption<GroupBy>[] = [
    { value: 'platform', label: 'Piattaforma' },
    { value: 'category', label: 'Categoria' },
  ];

  private row(h: HoldingDto): PositionRow {
    const gain = h.gain !== null && h.kind === 'security' ? h.gain : null;
    return {
      id: h.id,
      name: h.name,
      glyph: holdingGlyph(h),
      supporting: holdingSupporting(h),
      value: h.value,
      gainText:
        gain === null ? '' : `${formatEuro(gain, { signed: true })} · ${formatPercent(h.gainPct ?? 0, { signed: true })}`,
      gainTone: signTone(gain),
    };
  }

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
      g.positions.push(this.row(h));
    }
    const connected = new Set(this.positions.activeConnections().map((c) => c.platformId));
    return [...byId.values()]
      .map((g) => ({ ...g, total: Math.round(g.total * 100) / 100, connected: connected.has(g.id) }))
      .sort((a, b) => b.total - a.total);
  });

  /** Groups by category, in the order of the allocation. */
  protected readonly categoryGroups = computed(() =>
    this.store
      .categories()
      .map((c) => {
        const rows = this.store
          .holdings()
          .filter((h) => h.categoryId === c.categoryId)
          .map((h) => this.row(h));
        return { id: c.id, name: c.label, color: c.color, share: formatPercent(c.actualPct), total: c.value, positions: rows };
      })
      .filter((g) => g.positions.length > 0),
  );

  /** Unrealized gain of the securities ("+€ 922 · +13,3%"), from the summary. */
  protected readonly totalGain = computed(() => {
    const s = this.store.summary();
    if (!s || !s.costBasis) return null;
    return {
      text: `${formatEuro(s.unrealizedGain, { signed: true })} · ${formatPercent(s.unrealizedGainPct, { signed: true })}`,
      up: s.unrealizedGain >= 0,
    };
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
