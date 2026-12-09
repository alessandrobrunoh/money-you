import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PasswordStrengthMeter } from '../../components/password-strength/password-strength';
import { EMAIL_PATTERN, MIN_PASSWORD, authErrorMessage } from '../../data/auth-errors';
import { DeviceProfiles } from '../../data/device-profiles';

/**
 * Crea account — name, email, password (with the 1.4 strength meter) and the family's name. Calls
 * `POST /auth/register` (which also creates the household and a personal account and emails a verification link),
 * then starts the setup at 1.2 (`/onboarding/plan`). Opened from an invitation, `?email=` prefills the invited
 * address and `?returnUrl=` leads back to the invitation instead of the setup.
 */
@Component({
  selector: 'mu-register-page',
  imports: [BottomActions, Button, Card, ListIcon, Page, PasswordStrengthMeter, RouterLink, TextField, TopAppBar],
  templateUrl: './register-page.html',
  styleUrl: './register-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegisterPage {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly profiles = inject(DeviceProfiles);
  private readonly nameField = viewChild.required<TextField>('name');

  /** `?email=` (router input binding). */
  readonly emailParam = input<string | undefined>(undefined, { alias: 'email' });
  /** `?returnUrl=`: where to go once the account exists (an invitation link). */
  readonly returnUrl = input<string>();

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly displayName = signal('');
  protected readonly email = linkedSignal(() => this.emailParam() ?? '');
  /** Query of "Ho già un account": same way back and address. */
  protected readonly loginQuery = computed(() => {
    const query: Record<string, string> = {};
    const returnUrl = this.returnUrl();
    const email = this.emailParam();
    if (returnUrl) query['returnUrl'] = returnUrl;
    if (email) query['email'] = email;
    return query;
  });
  protected readonly password = signal('');
  protected readonly householdName = signal('');
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly serverError = signal<string | null>(null);

  protected readonly nameError = computed(() => {
    if (!this.submitted()) return null;
    const name = this.displayName().trim();
    if (!name) return 'Come ti chiami?';
    return name.length > 80 ? 'Al massimo 80 caratteri' : null;
  });
  protected readonly emailError = computed(() =>
    this.submitted() && !EMAIL_PATTERN.test(this.email().trim()) ? 'Inserisci un indirizzo email valido' : null,
  );
  protected readonly passwordError = computed(() =>
    this.submitted() && this.password().length < MIN_PASSWORD ? `Almeno ${MIN_PASSWORD} caratteri` : null,
  );
  protected readonly householdError = computed(() =>
    this.submitted() && this.householdName().trim().length > 80 ? 'Al massimo 80 caratteri' : null,
  );

  constructor() {
    afterNextRender(() => this.nameField().focus());
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    this.serverError.set(null);
    if (this.nameError() || this.emailError() || this.passwordError() || this.householdError() || this.busy()) return;
    this.busy.set(true);
    try {
      await this.session.register({
        email: this.email().trim(),
        password: this.password(),
        displayName: this.displayName().trim(),
        householdName: this.householdName().trim() || undefined,
      });
      this.profiles.remember(this.session.me());
      await this.router.navigateByUrl(this.returnUrl() || '/onboarding/plan', { replaceUrl: true });
    } catch (err) {
      this.serverError.set(authErrorMessage(err, 'register'));
    } finally {
      this.busy.set(false);
    }
  }
}
