import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  isDevMode,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PasswordStrengthMeter } from '../../components/password-strength/password-strength';
import { EMAIL_PATTERN, authErrorMessage } from '../../data/auth-errors';
import { DeviceProfiles } from '../../data/device-profiles';

/**
 * Demo account of the seeded data, prefilled like the mockup so the demo is one tap away. Development builds only:
 * a production build starts with empty fields.
 */
const DEMO = isDevMode() ? { email: 'papa@demo.money-you.app', password: 'demo-password' } : { email: '', password: '' };

/**
 * 1.4 Accedi — email + password with the wavy strength meter of the mockup. "Continua" calls `POST /auth/login`:
 * with two-step verification on it goes to `/login/2fa` (the MFA token travels in the navigation state), otherwise
 * to `returnUrl`. `?email=` prefills the address (profile switch 1.6, invitation link); `?reset=done` confirms a
 * password reset. "Crea un account" keeps `returnUrl` and `email`, so an invitee can register and come back.
 * The mockup's "Usa chiave di sicurezza" is hidden: there are no passkeys on the backend.
 */
@Component({
  selector: 'mu-login-page',
  imports: [BottomActions, Button, Callout, Card, ListIcon, Page, PasswordStrengthMeter, RouterLink, TextField, TopAppBar],
  templateUrl: './login-page.html',
  styleUrl: './login-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly profiles = inject(DeviceProfiles);
  private readonly emailField = viewChild.required<TextField>('mail');
  private readonly passwordField = viewChild.required<TextField>('pwd');

  /** `?email=` (router input binding: it also updates when only the query changes, e.g. after a sign-out). */
  readonly emailParam = input<string | undefined>(undefined, { alias: 'email' });
  /** `?returnUrl=`: where to go after signing in. */
  readonly returnUrl = input<string>();

  protected readonly email = linkedSignal(() => this.emailParam() ?? DEMO.email);
  protected readonly password = linkedSignal(() => (this.emailParam() ? '' : DEMO.password));
  protected readonly notice = signal(
    this.route.snapshot.queryParamMap.get('reset') === 'done'
      ? 'Password aggiornata. Accedi con quella nuova: gli altri dispositivi sono stati disconnessi.'
      : null,
  );
  /** Query of "Crea un account": the way back and the invited address. */
  protected readonly registerQuery = computed(() => {
    const query: Record<string, string> = {};
    const returnUrl = this.returnUrl();
    const email = this.emailParam();
    if (returnUrl) query['returnUrl'] = returnUrl;
    if (email) query['email'] = email;
    return query;
  });
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly serverError = signal<string | null>(null);

  protected readonly forgotQuery = computed(() => (EMAIL_PATTERN.test(this.email().trim()) ? { email: this.email().trim() } : {}));

  protected readonly emailError = computed(() =>
    this.submitted() && !EMAIL_PATTERN.test(this.email().trim()) ? 'Inserisci un indirizzo email valido' : null,
  );
  protected readonly passwordError = computed(() =>
    this.submitted() && !this.password() ? 'Inserisci la password principale' : null,
  );

  constructor() {
    afterNextRender(() => (this.email() ? this.passwordField() : this.emailField()).focus());
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    this.serverError.set(null);
    if (this.emailError() || this.passwordError() || this.busy()) return;
    this.busy.set(true);
    const returnUrl = this.returnUrl() || '/home';
    try {
      const result = await this.session.login(this.email().trim(), this.password());
      if (result.kind === 'mfa') {
        await this.router.navigate(['/login/2fa'], { queryParams: { returnUrl }, state: { mfaToken: result.mfaToken } });
      } else {
        this.profiles.remember(this.session.me());
        await this.router.navigateByUrl(returnUrl);
      }
    } catch (err) {
      this.serverError.set(authErrorMessage(err, 'login'));
    } finally {
      this.busy.set(false);
    }
  }
}
