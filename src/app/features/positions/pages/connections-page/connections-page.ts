import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProgressBar } from '../../../../shared/charts';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { KRAKEN_CONNECTION, REVOLUT_CONNECTION, TRADE_REPUBLIC_CONNECTION } from '../../data/connections.mock';

/** 3.1 Collegamenti — connected platforms, their permissions and data freshness. */
@Component({
  selector: 'mu-connections-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    Card,
    Media,
    Avatar,
    Badge,
    List,
    ListItem,
    ListIcon,
    Callout,
    Button,
    Fab,
    ProgressBar,
  ],
  templateUrl: './connections-page.html',
  styleUrl: './connections-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectionsPage {
  protected readonly kraken = KRAKEN_CONNECTION;
  protected readonly revolut = REVOLUT_CONNECTION;
  protected readonly tradeRepublic = TRADE_REPUBLIC_CONNECTION;
  protected readonly subtitle = '3 piattaforme collegate';

  protected readonly consentElapsed = signal(REVOLUT_CONNECTION.consentElapsed);
  protected readonly consentLeft = computed(() => this.revolut.consentDays - this.consentElapsed());

  /** Mock PSD2 renewal: the consent restarts from day 0. */
  protected renewConsent(): void {
    this.consentElapsed.set(0);
  }
}
