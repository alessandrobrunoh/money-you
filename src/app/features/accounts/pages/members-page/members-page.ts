import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { ChartSegment, StackedBar } from '../../../../shared/charts';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Slider } from '../../../../shared/ui/slider/slider';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { ACCOUNT_MEMBERS } from '../../data/accounts.mock';

/** 8.4 Membri e permessi — members, pending invite, permission switches and editable shares. */
@Component({
  selector: 'mu-members-page',
  imports: [
    RouterLink, TopAppBar, Page, Card, Avatar, Badge, Icon, Button, IconButton, SectionHeader, List, ListItem, ListIcon,
    Switch, StackedBar, Slider,
  ],
  templateUrl: './members-page.html',
  styleUrl: './members-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MembersPage {
  private readonly household = inject(HouseholdStore);

  /** Route param `:id`. */
  readonly id = input<string>('cointestato');

  protected readonly data = computed(() => ACCOUNT_MEMBERS[this.id() ?? ''] ?? ACCOUNT_MEMBERS['cointestato']!);
  protected readonly title = computed(
    () => this.household.accounts().find((a) => a.id === this.id())?.name ?? this.data().title,
  );

  protected readonly invite = linkedSignal(() => this.data().invite ?? null);
  protected readonly permissions = linkedSignal(() => this.data().permissions.map((p) => ({ ...p })));

  /** First owner's share in %, the second gets the rest. */
  protected readonly firstShare = linkedSignal(() => this.data().shares[0]?.pct ?? 50);
  protected readonly editingShares = signal(false);
  protected readonly shares = computed(() => {
    const [a, b] = this.data().shares;
    const first = this.firstShare();
    return [
      { ...a!, pct: first },
      { ...b!, pct: 100 - first },
    ];
  });
  protected readonly shareSegments = computed<ChartSegment[]>(() =>
    this.shares().map((s) => ({ value: s.pct, color: s.color, label: s.name })),
  );
  protected readonly pct = (v: number) => `${v}%`;

  protected setPermission(id: string, enabled: boolean): void {
    this.permissions.update((list) => list.map((p) => (p.id === id ? { ...p, enabled } : p)));
  }
}
