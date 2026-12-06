import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { ProgressBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { SWITCHER_GROUPS, SWITCHER_VISUALS } from '../../data/accounts.mock';

/**
 * 8.1 Cambia conto — bottom sheet open over a dimmed copy of Home. Picking a row switches
 * `HouseholdStore.activeAccountId`; "Cambia conto" goes to Home, "Gestisci" to the family view,
 * closing the sheet goes back.
 */
@Component({
  selector: 'mu-account-switcher-page',
  imports: [
    TopAppBar, Page, Card, ProgressBar, StatGrid, StatTile, IconButton, BottomSheet, ListIcon,
    SectionHeader, List, ListItem, Avatar, Icon, Button, EuroPipe, PercentPipe,
  ],
  templateUrl: './account-switcher-page.html',
  styleUrl: './account-switcher-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountSwitcherPage {
  protected readonly household = inject(HouseholdStore);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  protected readonly open = signal(true);
  protected readonly visuals = SWITCHER_VISUALS;
  /** Destination picked in the sheet; we navigate once the dialog has really closed. */
  private pendingUrl: string | null = null;

  protected readonly groups = computed(() => {
    const accounts = this.household.accounts();
    return SWITCHER_GROUPS.map((g) => ({
      ...g,
      accounts: g.accountIds.map((id) => accounts.find((a) => a.id === id)).filter((a) => !!a),
    }));
  });

  protected select(id: string): void {
    this.household.switchTo(id);
  }

  /**
   * Close the sheet first (it restores the document scroll it locked), then navigate.
   */
  protected go(url: string): void {
    this.pendingUrl = url;
    this.open.set(false);
  }

  protected onClosed(): void {
    if (this.pendingUrl) {
      void this.router.navigateByUrl(this.pendingUrl);
      return;
    }
    const state = this.location.getState() as { navigationId?: number } | null;
    if ((state?.navigationId ?? 1) > 1) this.location.back();
    else void this.router.navigateByUrl('/home');
  }
}
