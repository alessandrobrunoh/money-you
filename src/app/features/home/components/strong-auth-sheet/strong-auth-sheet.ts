import { ChangeDetectionStrategy, Component, computed, inject, model, output, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { TextField } from '../../../../shared/ui/text-field/text-field';

/**
 * Asks for the password before a sensitive action (`strong_auth_required`), calls `POST /auth/strong-auth` and
 * emits `confirmed` so the caller retries the action once.
 *
 * @example
 * <mu-strong-auth-sheet [(open)]="authOpen" (confirmed)="retry()" />
 */
@Component({
  selector: 'mu-strong-auth-sheet',
  imports: [BottomSheet, Button, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Conferma che sei tu" (closed)="reset()">
      <p class="mu-body-m mu-text-variant">Per applicare una proposta dell'agente inserisci la password del tuo account.</p>
      <mu-text-field
        label="Password"
        type="password"
        autocomplete="current-password"
        [error]="error()"
        [(value)]="password"
        (enter)="confirm()"
      />
      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" type="button" [disabled]="!canConfirm()" (click)="confirm()">
          {{ busy() ? 'Verifico…' : 'Conferma' }}
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StrongAuthSheet {
  private readonly session = inject(SessionService);

  readonly open = model(false);
  readonly confirmed = output<void>();

  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly canConfirm = computed(() => !this.busy() && this.password().length > 0);

  protected async confirm(): Promise<void> {
    if (!this.canConfirm()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.session.strongAuth({ password: this.password() });
      this.open.set(false);
      this.confirmed.emit();
    } catch (err) {
      const wrong = err instanceof ApiError && err.message === 'invalid_credentials';
      this.error.set(wrong ? 'Password non corretta.' : errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected reset(): void {
    this.password.set('');
    this.error.set(null);
  }
}
