import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { ProgressBar } from '../../../../shared/charts';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { passwordStrength } from '../../data/onboarding-password';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * 1.4 Accedi — email + master password with a wavy strength meter that follows what you type.
 * "Continua" validates and goes to `/login/2fa`; "Usa chiave di sicurezza" (a passkey is already
 * a second factor) goes straight to `/profiles`.
 */
@Component({
  selector: 'mu-login-page',
  imports: [BottomActions, Button, Card, ListIcon, Page, ProgressBar, RouterLink, TextField, TopAppBar],
  templateUrl: './login-page.html',
  styleUrl: './login-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly passwordField = viewChild.required<TextField>('pwd');

  // The mockup shows the form already filled in; we prefill the demo account so the seeded data is one tap away.
  protected readonly email = signal('papa@demo.money-you.app');
  protected readonly password = signal('demo-password');
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly serverError = signal<string | null>(null);

  protected readonly strength = computed(() => passwordStrength(this.password()));

  protected readonly emailError = computed(() =>
    this.submitted() && !EMAIL.test(this.email().trim()) ? 'Inserisci un indirizzo email valido' : null,
  );
  protected readonly passwordError = computed(() =>
    this.submitted() && !this.password() ? 'Inserisci la password principale' : null,
  );

  constructor() {
    afterNextRender(() => this.passwordField().focus());
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    this.serverError.set(null);
    if (this.emailError() || this.passwordError() || this.busy()) return;
    this.busy.set(true);
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl') ?? '/home';
    try {
      const result = await this.session.login(this.email().trim(), this.password());
      if (result.kind === 'mfa') {
        await this.router.navigate(['/login/2fa'], { queryParams: { returnUrl }, state: { mfaToken: result.mfaToken } });
      } else {
        await this.router.navigateByUrl(returnUrl);
      }
    } catch (err) {
      this.serverError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
