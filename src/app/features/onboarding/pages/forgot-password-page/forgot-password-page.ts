import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Page } from '../../../../shared/ui/page/page';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { EMAIL_PATTERN, authErrorMessage } from '../../data/auth-errors';

/**
 * Password dimenticata — asks for the email and calls `POST /auth/password/forgot`. The server answers 202 whether
 * or not the address exists, so the confirmation never reveals it. The link opens `/reset-password?token=…`.
 */
@Component({
  selector: 'mu-forgot-password-page',
  imports: [BottomActions, Button, Callout, Page, RouterLink, TextField, TopAppBar],
  templateUrl: './forgot-password-page.html',
  styleUrl: './forgot-password-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForgotPasswordPage {
  private readonly session = inject(SessionService);
  private readonly field = viewChild.required(TextField);

  protected readonly email = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('email') ?? '');
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly sent = signal(false);
  protected readonly serverError = signal<string | null>(null);

  protected readonly emailError = computed(() =>
    this.submitted() && !EMAIL_PATTERN.test(this.email().trim()) ? 'Inserisci un indirizzo email valido' : null,
  );

  constructor() {
    afterNextRender(() => this.field().focus());
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    this.serverError.set(null);
    if (this.emailError() || this.busy()) return;
    this.busy.set(true);
    try {
      await this.session.forgotPassword(this.email().trim());
      this.sent.set(true);
    } catch (err) {
      this.serverError.set(authErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
