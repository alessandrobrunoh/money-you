import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { api } from '../../../../core/api/api-client';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SecurityEvent, SessionService, TotpSetup } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { DeviceLock } from '../../../onboarding/data/device-lock';
import { ChangePasswordSheet } from '../../components/change-password-sheet/change-password-sheet';
import { ProtectionStatusCard } from '../../components/protection-status-card/protection-status-card';
import { RecoveryCodesSheet } from '../../components/recovery-codes-sheet/recovery-codes-sheet';
import { TotpSetupSheet } from '../../components/totp-setup-sheet/totp-setup-sheet';
import { protectionLevel, securityEventRow } from '../../data/security-format';
import { lockSummary } from '../../data/settings.config';

const EVENTS_PREVIEW = 5;

/**
 * 1.8 Sicurezza e privacy — protection status, two-step verification (enrol with the secret / otpauth link, confirm
 * with a code, recovery codes shown once, regenerate, disable), password change, email verification with resend,
 * the device PIN (managed in 1.9), "Nascondi importi", the security log and sign-out. Sensitive steps go through
 * the strong-auth sheet.
 */
@Component({
  selector: 'mu-security-page',
  imports: [
    Badge,
    BottomActions,
    BottomSheet,
    Button,
    Callout,
    ChangePasswordSheet,
    List,
    ListIcon,
    ListItem,
    Page,
    ProtectionStatusCard,
    RecoveryCodesSheet,
    RouterLink,
    SectionHeader,
    StrongAuthSheet,
    Switch,
    TextField,
    TopAppBar,
    TotpSetupSheet,
  ],
  templateUrl: './security-page.html',
  styleUrl: './security-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SecurityPage {
  protected readonly session = inject(SessionService);
  protected readonly household = inject(HouseholdStore);
  protected readonly lock = inject(DeviceLock);
  private readonly auth = viewChild.required(StrongAuthSheet);

  private readonly eventsRes = httpResource<SecurityEvent[]>(() =>
    this.session.me() ? api('/auth/security-events?limit=50') : undefined,
  );

  protected readonly user = computed(() => this.session.me()?.user);
  protected readonly totpOn = computed(() => this.user()?.totpEnabled ?? false);
  protected readonly emailVerified = computed(() => this.user()?.emailVerified ?? false);
  protected readonly codesLeft = this.session.recoveryCodesRemaining;
  protected readonly protection = computed(() =>
    protectionLevel({ totp: this.totpOn(), pin: this.lock.hasPin(), emailVerified: this.emailVerified() }),
  );
  protected readonly lockSummary = computed(() => lockSummary(this.lock.lockAfterSeconds()));

  protected readonly showAllEvents = signal(false);
  private readonly allEvents = computed(() =>
    this.eventsRes.hasValue() ? this.eventsRes.value().map(securityEventRow) : [],
  );
  protected readonly events = computed(() =>
    this.showAllEvents() ? this.allEvents() : this.allEvents().slice(0, EVENTS_PREVIEW),
  );
  protected readonly moreEvents = computed(() => this.allEvents().length > EVENTS_PREVIEW);
  protected readonly eventsLoading = this.eventsRes.isLoading;

  // Sheets and their state
  protected readonly setup = signal<TotpSetup | null>(null);
  protected readonly setupOpen = signal(false);
  protected readonly codes = signal<string[]>([]);
  protected readonly codesOpen = signal(false);
  protected readonly passwordOpen = signal(false);
  protected readonly disableOpen = signal(false);
  protected readonly disablePassword = signal('');
  protected readonly disableError = signal<string | null>(null);

  protected readonly busy = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  /** Start enrolment: strong auth (password), then the secret. */
  protected async enableTotp(): Promise<void> {
    await this.act('totp', async () => {
      const setup = await this.auth().run(() => this.session.totpSetup());
      if (!setup) return;
      this.setup.set(setup);
      this.setupOpen.set(true);
    });
  }

  protected onEnabled(codes: string[]): void {
    this.codes.set(codes);
    this.codesOpen.set(true);
    this.notice.set('Verifica in due passaggi attiva. Dal prossimo accesso ti chiederemo il codice.');
    this.eventsRes.reload();
  }

  protected async regenerateCodes(): Promise<void> {
    await this.act('codes', async () => {
      const codes = await this.auth().run(() => this.session.regenerateRecoveryCodes());
      if (!codes) return;
      this.codes.set(codes);
      this.codesOpen.set(true);
      this.eventsRes.reload();
    });
  }

  protected openDisable(): void {
    this.disablePassword.set('');
    this.disableError.set(null);
    this.disableOpen.set(true);
  }

  /** Disable with the password; the same password also gives the strong auth the endpoint needs. */
  protected async disableTotp(): Promise<void> {
    const password = this.disablePassword();
    if (!password || this.busy()) return;
    this.busy.set('disable');
    this.disableError.set(null);
    try {
      try {
        await this.session.totpDisable({ password });
      } catch (err) {
        if (!ApiError.from(err).needsStrongAuth) throw err;
        await this.session.strongAuth({ password });
        await this.session.totpDisable({ password });
      }
      this.disableOpen.set(false);
      this.notice.set('Verifica in due passaggi disattivata. Ti abbiamo mandato un avviso via email.');
      this.eventsRes.reload();
    } catch (err) {
      const e = ApiError.from(err);
      this.disableError.set(e.status === 403 ? 'Password non corretta.' : errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }

  protected onPasswordChanged(): void {
    this.notice.set('Password cambiata. Gli altri dispositivi sono stati disconnessi.');
    this.eventsRes.reload();
  }

  protected async resendVerification(): Promise<void> {
    await this.act('email', async () => {
      try {
        await this.session.resendVerification();
        this.notice.set(`Ti abbiamo mandato un nuovo link a ${this.user()?.email}.`);
      } catch (err) {
        if (ApiError.from(err).status !== 409) throw err;
        await this.session.loadMe();
      }
    });
  }

  protected readonly signingOut = signal(false);

  protected logout(): void {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    void this.session.logout().finally(() => this.signingOut.set(false));
  }

  private async act(key: string, work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(key);
    this.error.set(null);
    this.notice.set(null);
    try {
      await work();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }
}
