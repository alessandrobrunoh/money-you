import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Page } from '../../../../shared/ui/page/page';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PasswordStrengthMeter } from '../../components/password-strength/password-strength';
import { MIN_PASSWORD, authErrorMessage } from '../../data/auth-errors';

/**
 * Nuova password — the emailed link `/reset-password?token=…`. Calls `POST /auth/password/reset`, which signs out
 * every device, then goes to the login page with a confirmation (`?reset=done`).
 */
@Component({
  selector: 'mu-reset-password-page',
  imports: [BottomActions, Button, Callout, Page, PasswordStrengthMeter, RouterLink, TextField, TopAppBar],
  templateUrl: './reset-password-page.html',
  styleUrl: './reset-password-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResetPasswordPage {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);

  /** `?token=` from the email link (router input binding). */
  readonly token = input<string>();

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly password = signal('');
  protected readonly confirm = signal('');
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly serverError = signal<string | null>(null);

  protected readonly passwordError = computed(() =>
    this.submitted() && this.password().length < MIN_PASSWORD ? `Almeno ${MIN_PASSWORD} caratteri` : null,
  );
  protected readonly confirmError = computed(() =>
    this.submitted() && this.confirm() !== this.password() ? 'Le due password non coincidono' : null,
  );

  protected async submit(): Promise<void> {
    const token = this.token();
    this.submitted.set(true);
    this.serverError.set(null);
    if (!token || this.passwordError() || this.confirmError() || this.busy()) return;
    this.busy.set(true);
    try {
      await this.session.resetPassword(token, this.password());
      // Every session was revoked, this one included: drop it locally before going to the login page.
      if (this.session.isAuthenticated()) await this.session.logout();
      await this.router.navigate(['/login'], { queryParams: { reset: 'done' }, replaceUrl: true });
    } catch (err) {
      this.serverError.set(authErrorMessage(err, 'token'));
    } finally {
      this.busy.set(false);
    }
  }
}
