import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { ChartSegment, DonutChart, Legend, LegendItem, ProgressRing, StackedBar } from '../../../../shared/charts';
import { formatEuro, formatPercent } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { goalProgress } from '../../../goals/data/goal-format';
import { GoalsStore } from '../../../goals/data/goals-store';
import { FAMILY_HERO, FAMILY_ROWS, PERSON_COLORS, SHARED_GOALS } from '../../data/accounts.mock';

const HIDDEN = '€ •••';

/** 8.2 Patrimonio famiglia — dark hero with donut, accounts, owners bar, shared goals. */
@Component({
  selector: 'mu-family-page',
  imports: [
    RouterLink, TopAppBar, Page, Card, DonutChart, Badge, SectionHeader, List, ListItem, Avatar, StackedBar, Legend,
    ProgressRing, Callout, IconButton, Menu,
  ],
  templateUrl: './family-page.html',
  styleUrl: './family-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FamilyPage {
  protected readonly household = inject(HouseholdStore);
  private readonly goals = inject(GoalsStore);
  private readonly router = inject(Router);

  protected readonly hero = FAMILY_HERO;
  private readonly hidden = this.household.hideAmounts;

  protected money(value: number, signed = false): string {
    return this.hidden() ? HIDDEN : formatEuro(value, { signed });
  }

  protected readonly total = computed(() => this.money(this.household.familyTotal()));
  protected readonly delta = computed(() =>
    this.hidden() ? `▲ ${HIDDEN}` : `▲ ${formatEuro(this.hero.ytdDelta)} · ${formatPercent(this.hero.ytdPct, { signed: true })}`,
  );

  protected readonly rows = computed(() => {
    const accounts = this.household.accounts();
    const total = this.household.familyTotal();
    return FAMILY_ROWS.map((row) => {
      const value = accounts.find((a) => a.id === row.accountId)?.value ?? 0;
      return { ...row, value, amount: this.money(value), share: formatPercent((value / total) * 100) };
    });
  });

  protected readonly donut = computed<ChartSegment[]>(() =>
    this.rows().map((r) => ({ value: r.value, color: r.color, label: r.title })),
  );

  /** Each account's value split evenly between its owners. */
  private readonly owners = computed(() => {
    const totals = new Map<string, number>();
    for (const a of this.household.accounts()) {
      if (a.kind === 'sandbox' || a.value <= 0) continue;
      for (const o of a.owners) totals.set(o, (totals.get(o) ?? 0) + a.value / a.owners.length);
    }
    return this.household
      .people()
      .filter((p) => totals.has(p.id))
      .map((p) => ({ name: p.name, value: Math.round(totals.get(p.id)!), color: PERSON_COLORS[p.id] ?? 'var(--mu-secondary)' }));
  });
  protected readonly ownerSegments = computed<ChartSegment[]>(() =>
    this.owners().map((o) => ({ value: o.value, color: o.color, label: o.name })),
  );
  protected readonly ownerLegend = computed<LegendItem[]>(() =>
    this.owners().map((o) => ({ color: o.color, label: o.name, value: this.money(o.value) })),
  );

  protected readonly sharedGoals = computed(() =>
    SHARED_GOALS.map((g) => {
      const stored = g.goalId ? this.goals.byId(g.goalId) : undefined;
      const pct = stored ? Math.round(goalProgress(stored)) : g.pct;
      return { ...g, pct, link: stored ? ['/goals', stored.id] : null };
    }),
  );

  protected readonly menuItems: MenuItem<string>[] = [
    { value: '/accounts/new', label: 'Nuovo conto', icon: 'add' },
    { value: '/accounts/switch', label: 'Cambia conto', icon: 'swap_horiz' },
  ];

  protected openRow(accountId: string): void {
    if (accountId === 'personale') this.household.switchTo('personale');
  }

  protected onMenu(url: string): void {
    void this.router.navigateByUrl(url);
  }
}
