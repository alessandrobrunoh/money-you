import { ChangeDetectionStrategy, Component, computed, inject, model, output, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { PasswordStrengthMeter } from '../../../onboarding/components/password-strength/password-strength';
import { MIN_PASSWORD } from '../../../onboarding/data/auth-errors';

/**
 * 1.8 "Cambia password": current password, new one (with the 1.4 strength meter) and confirmation.
 * `POST /auth/password` keeps this session and signs out the other devices.
 *
 * @example <mu-change-password-sheet [(open)]="passwordOpen" (changed)="onChanged()" />
 */
@Component({
  selector: 'mu-change-password-sheet',
  imports: [BottomSheet, Button, PasswordStrengthMeter, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Cambia password" (closed)="reset()">
      <p class="mu-body-m mu-text-variant text">Gli altri dispositivi verranno disconnessi.</p>
      <mu-text-field
        label="Password attuale"
        type="password"
        autocomplete="current-password"
        leadingIcon="lock"
        [error]="currentError()"
        [(value)]="current"
      />
      <mu-text-field
        label="Nuova password"
        type="password"
        autocomplete="new-password"
        leadingIcon="lock"
        [supportingText]="'Almeno ' + minPassword + ' caratteri'"
        [error]="nextError()"
        [(value)]="next"
      />
      <mu-password-strength [password]="next()" />
      <mu-text-field
        label="Ripeti la nuova password"
        type="password"
        autocomplete="new-password"
        leadingIcon="lock"
        [error]="confirmError()"
        [(value)]="confirm"
        (enter)="save()"
      />
      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" type="button" [disabled]="busy()" (click)="save()">Salva</button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .text {
      margin: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChangePasswordSheet {
  private readonly session = inject(SessionService);

  readonly open = model(false);
  readonly changed = output<void>();

  protected readonly minPassword = MIN_PASSWORD;
  protected readonly current = signal('');
  protected readonly next = signal('');
  protected readonly confirm = signal('');
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly serverError = signal<string | null>(null);

  protected readonly currentError = computed(() =>
    this.submitted() && !this.current() ? 'Inserisci la password attuale' : this.serverError(),
  );
  protected readonly nextError = computed(() =>
    this.submitted() && this.next().length < MIN_PASSWORD ? `Almeno ${MIN_PASSWORD} caratteri` : null,
  );
  protected readonly confirmError = computed(() =>
    this.submitted() && this.confirm() !== this.next() ? 'Le due password non coincidono' : null,
  );

  protected async save(): Promise<void> {
    this.submitted.set(true);
    this.serverError.set(null);
    if (this.currentError() || this.nextError() || this.confirmError() || this.busy()) return;
    this.busy.set(true);
    try {
      await this.session.changePassword(this.current(), this.next());
      this.open.set(false);
      this.changed.emit();
    } catch (err) {
      const e = ApiError.from(err);
      this.serverError.set(e.status === 403 ? 'Password attuale non corretta.' : errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected reset(): void {
    this.current.set('');
    this.next.set('');
    this.confirm.set('');
    this.submitted.set(false);
    this.serverError.set(null);
  }
}
