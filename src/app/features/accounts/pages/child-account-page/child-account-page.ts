import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { BarChart, BarDatum, Legend, LegendItem, LineChart, LineSeries, ProgressRing } from '../../../../shared/charts';
import { EuroPipe } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Shape } from '../../../../shared/ui/shape/shape';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { CHILD_ACCOUNTS } from '../../data/accounts.mock';

/** 8.6 Conto figlio — hero, projection to 18, risk glide path, contributors, gift link, tutor rules. */
@Component({
  selector: 'mu-child-account-page',
  imports: [
    TopAppBar, Page, Card, Shape, ProgressRing, LineChart, BarChart, Legend, SectionHeader, List, ListItem, ListIcon,
    Avatar, Media, Button, IconButton, Menu, BottomSheet, EuroPipe,
  ],
  templateUrl: './child-account-page.html',
  styleUrl: './child-account-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChildAccountPage {
  private readonly household = inject(HouseholdStore);
  private readonly router = inject(Router);

  /** Route param `:id`. */
  readonly id = input<string>('ethan');

  protected readonly child = computed(() => CHILD_ACCOUNTS[this.id() ?? ''] ?? CHILD_ACCOUNTS['ethan']!);
  /** Balance comes from the household store (shared with 8.1 / 8.2). */
  protected readonly balance = computed(
    () => this.household.accounts().find((a) => a.id === this.child().id)?.value ?? 0,
  );

  protected readonly series = computed<LineSeries[]>(() => {
    const p = this.child().projection;
    return [
      { values: p.estimate, color: 'var(--mu-outline-variant)', width: 2, dashed: true, label: 'Obiettivo' },
      { values: p.base, color: 'var(--mu-success)', area: true, endDot: true, label: 'Stima con PAC' },
    ];
  });
  /** End dot sits 10px below the top of the 80px plot, as in the mockup. */
  protected readonly chartRange = computed(() => {
    const base = this.child().projection.base;
    const lo = base[0]!;
    const hi = base[base.length - 1]!;
    return { min: lo, max: hi + ((hi - lo) / 64) * 4 };
  });

  protected readonly glide = computed<BarDatum[]>(() =>
    this.child().equityPath.map((equity, i) => ({
      segments: [
        { value: equity, color: i === 0 ? 'var(--mu-success)' : 'var(--mu-success-container)' },
        { value: 100 - equity, color: i === 0 ? 'var(--mu-tertiary)' : 'var(--mu-tertiary-container)' },
      ],
    })),
  );
  protected readonly glideLegend = computed<LegendItem[]>(() => {
    const now = this.child().equityPath[0] ?? 0;
    return [
      { color: 'var(--mu-success)', label: `Azionario globale ${now}%` },
      { color: 'var(--mu-tertiary)', label: `Obbligazioni ${100 - now}%` },
    ];
  });

  protected readonly menuItems: MenuItem<string>[] = [
    { value: 'members', label: 'Tutori e permessi', icon: 'group' },
    { value: 'family', label: 'Vista famiglia', icon: 'family_restroom' },
  ];

  protected readonly shared = signal(false);
  protected readonly rule = signal<{ headline: string; detail: string } | null>(null);
  protected readonly ruleOpen = computed(() => this.rule() !== null);

  protected share(): void {
    this.shared.set(true);
  }

  protected onMenu(value: string): void {
    void this.router.navigateByUrl(value === 'family' ? '/family' : '/accounts/cointestato/members');
  }
}
