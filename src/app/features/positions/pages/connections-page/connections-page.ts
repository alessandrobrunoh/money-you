import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { ProgressBar } from '../../../../shared/charts';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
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
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { daysSince, relativeTime } from '../../data/dates';
import { PlatformMark, connectionDetail, platformMark } from '../../data/platforms';
import { PSD2_CONSENT_DAYS, PositionsApi } from '../../data/positions-api';
import { ConnectionDto } from '../../data/positions.dto';

interface ApiPermission {
  label: string;
  granted: boolean;
}

/** Manual imports older than this are flagged as stale. */
const STALE_IMPORT_DAYS = 30;
/** The PSD2 consent bar turns orange in the last month. */
const CONSENT_WARNING_DAYS = 30;

interface ConnectionCard {
  id: string;
  platformId: string;
  name: string;
  detail: string;
  mark: PlatformMark;
  variant: 'api' | 'psd2' | 'import';
  lastSync: string;
  /** Sync failed or the consent expired. */
  problem: boolean;
  permissions: ApiPermission[];
  verified: boolean;
  consentLeft: number;
  consentElapsed: number;
  daysSinceImport: number | null;
  stale: boolean;
}

function toCard(c: ConnectionDto): ConnectionCard {
  const name = c.platform?.name ?? 'Piattaforma';
  const variant = c.method === 'api_key' || c.method === 'wallet' ? 'api' : c.method === 'psd2' ? 'psd2' : 'import';
  const consentLeft = Math.max(0, Math.min(PSD2_CONSENT_DAYS, c.consentDaysLeft ?? 0));
  const daysSinceImport = c.lastSyncAt ? daysSince(c.lastSyncAt) : null;
  // a public wallet address can never move funds; an API key only once verified as read-only
  const readOnly = c.method === 'wallet' || c.verifiedReadOnly;
  return {
    id: c.id,
    platformId: c.platformId,
    name,
    detail: connectionDetail(c),
    mark: platformMark(c.platform ?? { slug: c.platformId, initials: name.charAt(0), color: 'primary' }),
    variant,
    lastSync: c.lastSyncAt ? relativeTime(c.lastSyncAt) : 'mai',
    problem: c.status === 'error' || c.status === 'expired',
    permissions: [
      { label: 'Vedere saldi e storico', granted: true },
      { label: 'Fare ordini', granted: !readOnly },
      { label: 'Prelevare fondi', granted: !readOnly },
    ],
    verified: readOnly,
    consentLeft,
    consentElapsed: PSD2_CONSENT_DAYS - consentLeft,
    daysSinceImport,
    stale: daysSinceImport === null || daysSinceImport > STALE_IMPORT_DAYS,
  };
}

/** 3.1 Collegamenti — connected platforms, their permissions and data freshness. */
@Component({
  selector: 'mu-connections-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TopAppBar,
    Page,
    Card,
    Media,
    PlatformAvatar,
    Badge,
    List,
    ListItem,
    ListIcon,
    Callout,
    Button,
    Fab,
    ProgressBar,
    BottomSheet,
  ],
  templateUrl: './connections-page.html',
  styleUrl: './connections-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectionsPage {
  private readonly positions = inject(PositionsApi);

  protected readonly consentDays = PSD2_CONSENT_DAYS;
  protected readonly warningDays = CONSENT_WARNING_DAYS;
  protected readonly canWrite = this.positions.canWrite;
  protected readonly loaded = this.positions.connectionsLoaded;

  protected readonly cards = computed(() => this.positions.activeConnections().map(toCard));

  protected readonly subtitle = computed(() => {
    const n = this.cards().length;
    return n === 1 ? '1 piattaforma collegata' : `${n} piattaforme collegate`;
  });

  protected readonly busy = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  protected async renewConsent(card: ConnectionCard): Promise<void> {
    if (this.busy()) return;
    this.busy.set(card.id);
    this.error.set(null);
    try {
      await this.positions.renewConsent(card.id);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }

  /* ───────── disconnect ───────── */
  protected readonly confirming = signal<ConnectionCard | null>(null);
  protected readonly sheetOpen = signal(false);

  protected askDisconnect(card: ConnectionCard): void {
    this.confirming.set(card);
    this.sheetOpen.set(true);
  }

  protected async disconnect(): Promise<void> {
    const card = this.confirming();
    if (!card || this.busy()) return;
    this.busy.set(card.id);
    this.error.set(null);
    try {
      await this.positions.disconnect(card.id);
      this.sheetOpen.set(false);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.sheetOpen.set(false);
    } finally {
      this.busy.set(null);
    }
  }
}
