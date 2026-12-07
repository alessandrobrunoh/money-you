import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { api } from '../../../../core/api/api-client';
import { errorMessage } from '../../../../core/api/api-error';
import { DeviceSession, SessionService } from '../../../../core/auth/session';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { DeviceLock, MAX_PIN_FAILURES } from '../../../onboarding/data/device-lock';
import { PinSetupSheet } from '../../components/pin-setup-sheet/pin-setup-sheet';
import { deviceRow } from '../../data/security-format';
import { LOCK_OPTIONS } from '../../data/settings.config';

/**
 * 1.9 Protezione dispositivo — the local PIN (set / change / lock now / remove, D8), the auto-lock delay, the on-device
 * defences against guessing, and the signed-in devices from `GET /auth/sessions` (remove one, or all the others;
 * "Telefono rubato?" also signs this one out).
 */
@Component({
  selector: 'mu-device-protection-page',
  imports: [
    Badge,
    BottomSheet,
    Button,
    ButtonGroup,
    Callout,
    Card,
    List,
    ListIcon,
    ListItem,
    Page,
    PinSetupSheet,
    SectionHeader,
    Switch,
    TopAppBar,
  ],
  templateUrl: './device-protection-page.html',
  styleUrl: './device-protection-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeviceProtectionPage {
  private readonly session = inject(SessionService);
  protected readonly lock = inject(DeviceLock);
  /** Without a PIN the choice is shown but disabled, with the reason below it (O5: it used to vanish). */
  protected readonly lockOptions = computed(() =>
    this.lock.hasPin() ? LOCK_OPTIONS : LOCK_OPTIONS.map((o) => ({ ...o, disabled: true })),
  );
  protected readonly maxFailures = MAX_PIN_FAILURES;

  private readonly sessionsRes = httpResource<DeviceSession[]>(() => (this.session.me() ? api('/auth/sessions') : undefined));
  protected readonly devices = computed(() => (this.sessionsRes.hasValue() ? this.sessionsRes.value().map(deviceRow) : []));
  protected readonly others = computed(() => this.devices().filter((d) => !d.current).length);

  protected readonly pinOpen = signal(false);
  protected readonly stolenOpen = signal(false);
  protected readonly busy = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  protected onPinSaved(): void {
    this.notice.set('PIN salvato su questo dispositivo.');
  }

  /** Lock the app right away: the unlock screen asks for the PIN and comes back here. */
  protected lockNow(): void {
    this.session.lock();
  }

  protected removePin(): void {
    this.lock.removePin();
    this.notice.set('PIN rimosso: l\'app si apre senza chiederlo.');
  }

  protected async revoke(id: string): Promise<void> {
    await this.act(id, () => this.session.revokeSession(id), 'Dispositivo disconnesso.');
  }

  protected async revokeOthers(): Promise<void> {
    await this.act('others', () => this.session.revokeOtherSessions(), 'Gli altri dispositivi sono stati disconnessi.');
  }

  /** Stolen phone: drop every other session, then sign out of this one too. */
  protected async disconnectAll(): Promise<void> {
    this.stolenOpen.set(false);
    await this.act('all', async () => {
      await this.session.revokeOtherSessions();
      await this.session.logout();
    });
  }

  private async act(key: string, work: () => Promise<void>, done?: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(key);
    this.error.set(null);
    this.notice.set(null);
    try {
      await work();
      if (done) this.notice.set(done);
      this.sessionsRes.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }
}
