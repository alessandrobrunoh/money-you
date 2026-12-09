import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { ProgressRing } from '../../../../shared/charts';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { CodeInput } from '../../../../shared/ui/code-input/code-input';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { authErrorMessage } from '../../data/auth-errors';
import { DeviceProfiles } from '../../data/device-profiles';

/** TOTP step (RFC 6238 default, as `POST /auth/totp/setup` reports). */
const PERIOD = 30;

const secondsLeft = () => PERIOD - (Math.floor(Date.now() / 1000) % PERIOD);

/**
 * 1.5 Verifica in due passaggi — second login step. The MFA token comes from the login page through
 * `history.state` (with `returnUrl` in the query string); without it (e.g. after a reload) the page goes back to
 * `/login`. The 6-digit code is sent as soon as it is complete; "Codice di recupero" switches to a single-use
 * recovery code. The ring follows the real 30 s TOTP window. Methods the backend does not have (FIDO2 key,
 * approval from another device, "remember this phone") are hidden.
 */
@Component({
  selector: 'mu-two-factor-page',
  imports: [
    BottomActions,
    Button,
    Card,
    CodeInput,
    List,
    ListIcon,
    ListItem,
    Page,
    ProgressRing,
    SectionHeader,
    TextField,
    TopAppBar,
  ],
  templateUrl: './two-factor-page.html',
  styleUrl: './two-factor-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TwoFactorPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly profiles = inject(DeviceProfiles);
  private readonly codeInput = viewChild(CodeInput);
  private readonly recoveryField = viewChild(TextField);

  private readonly mfaToken: string | null =
    (this.router.currentNavigation()?.extras.state?.['mfaToken'] as string | undefined) ??
    (history.state?.mfaToken as string | undefined) ??
    null;

  protected readonly mode = signal<'code' | 'recovery'>('code');
  protected readonly code = signal('');
  protected readonly recoveryCode = signal('');
  protected readonly seconds = signal(secondsLeft());
  protected readonly busy = signal(false);
  protected readonly error = signal(false);
  protected readonly status = signal('');

  protected readonly period = PERIOD;
  protected readonly complete = computed(() => this.code().length === 6);

  constructor() {
    if (!this.mfaToken) {
      void this.router.navigate(['/login'], { queryParamsHandling: 'preserve', replaceUrl: true });
      return;
    }
    const timer = setInterval(() => this.seconds.set(secondsLeft()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    afterNextRender(() => this.codeInput()?.focus());
  }

  protected onInput(): void {
    this.error.set(false);
    this.status.set('');
  }

  protected useRecovery(on: boolean): void {
    this.mode.set(on ? 'recovery' : 'code');
    this.onInput();
    setTimeout(() => (on ? this.recoveryField()?.focus() : this.codeInput()?.focus()));
  }

  protected async verify(): Promise<void> {
    if (this.busy() || !this.mfaToken) return;
    const recovery = this.mode() === 'recovery';
    if (recovery ? !this.recoveryCode().trim() : !this.complete()) {
      this.error.set(true);
      this.status.set(recovery ? 'Inserisci un codice di recupero.' : 'Inserisci tutte e 6 le cifre.');
      if (!recovery) this.codeInput()?.focus();
      return;
    }
    this.busy.set(true);
    this.status.set('');
    try {
      await this.session.loginMfa(
        this.mfaToken,
        recovery ? { recoveryCode: this.recoveryCode().trim() } : { code: this.code() },
      );
      this.profiles.remember(this.session.me());
      await this.router.navigateByUrl(this.route.snapshot.queryParamMap.get('returnUrl') ?? '/home', { replaceUrl: true });
    } catch (err) {
      this.error.set(true);
      this.status.set(authErrorMessage(err, 'code'));
      if (!recovery) this.codeInput()?.reset();
    } finally {
      this.busy.set(false);
    }
  }
}
