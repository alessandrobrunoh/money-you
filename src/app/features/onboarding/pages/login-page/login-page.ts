import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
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
  private readonly passwordField = viewChild.required<TextField>('pwd');

  // Mock: the mockup shows the form already filled in, with the password field focused.
  protected readonly email = signal('papa@email.it');
  protected readonly password = signal('Montagna#2025!');
  protected readonly submitted = signal(false);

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

  protected submit(): void {
    this.submitted.set(true);
    if (this.emailError() || this.passwordError()) return;
    void this.router.navigateByUrl('/login/2fa');
  }
}
