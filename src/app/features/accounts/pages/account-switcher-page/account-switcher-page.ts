import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { Account } from '../../../../core/models/finance';
import { ProgressBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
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
import { SwitcherVisual, accountScopedParent, isOwnAccount, switcherVisual } from '../../data/accounts.config';

interface SwitcherRow {
  account: Account;
  visual: SwitcherVisual;
}

interface SwitcherGroup {
  label: string;
  rows: SwitcherRow[];
}

/**
 * 8.1 Cambia conto — bottom sheet open over a dimmed copy of Home. The accounts are the ones the API lets the user
 * see (`/accounts`), split into their own (personal, simulations) and shared ones (joint, children, read-only).
 * Every row shows its balance. One tap on a row switches the active account (persisted in `/me/preferences`) and
 * closes the sheet; "Persone e permessi" opens the active account's management screen (8.4: people, permissions,
 * closing), "Nuovo conto" the wizard, the "Vista famiglia" card the family view; closing the sheet goes back.
 */
@Component({
  selector: 'mu-account-switcher-page',
  imports: [
    TopAppBar, Page, Card, ProgressBar, StatGrid, StatTile, IconButton, BottomSheet, ListIcon,
    SectionHeader, List, ListItem, Avatar, Icon, Button, EuroPipe, PercentPipe, Callout,
  ],
  templateUrl: './account-switcher-page.html',
  styleUrl: './account-switcher-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountSwitcherPage {
  protected readonly household = inject(HouseholdStore);
  protected readonly portfolio = inject(PortfolioStore);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  protected readonly open = signal(true);
  /** Destination picked in the sheet; we navigate once the dialog has really closed. */
  private pendingUrl: string | null = null;

  protected readonly groups = computed<SwitcherGroup[]>(() => {
    const roles = new Map(this.household.accountRows().map((a) => [a.id, a]));
    const mine: SwitcherRow[] = [];
    const shared: SwitcherRow[] = [];
    for (const account of this.household.accounts()) {
      const row = roles.get(account.id);
      if (!row || row.status === 'closed') continue;
      const entry = { account, visual: switcherVisual(account, row.role) };
      (isOwnAccount(row.kind, row.role) ? mine : shared).push(entry);
    }
    return [
      { label: 'I MIEI CONTI', rows: mine },
      { label: 'CONDIVISI', rows: shared },
    ].filter((g) => g.rows.length > 0);
  });

  /**
   * One tap switches and closes (F3). Back to the screen that opened the sheet, unless that screen shows one object
   * of the previous account (a position, a goal…): it would answer 404 on the new account (F7), so go to its list.
   */
  protected select(id: string): void {
    if (id !== this.household.activeAccountId()) this.household.switchTo(id);
    const from = this.router.lastSuccessfulNavigation()?.previousNavigation?.finalUrl;
    const fallback = from ? accountScopedParent(this.router.serializeUrl(from)) : null;
    if (fallback) this.go(fallback);
    else this.open.set(false);
  }

  /** "Gestisci": people, permissions and closing of the selected account (the family view has its own card). */
  protected manage(): void {
    const id = this.household.activeAccountId();
    this.go(id ? `/accounts/${id}/members` : '/family');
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
      // Replace the sheet's entry: back from the destination returns to the screen that opened the sheet.
      void this.router.navigateByUrl(this.pendingUrl, { replaceUrl: true });
      return;
    }
    const state = this.location.getState() as { navigationId?: number } | null;
    if ((state?.navigationId ?? 1) > 1) this.location.back();
    else void this.router.navigateByUrl('/home');
  }
}
