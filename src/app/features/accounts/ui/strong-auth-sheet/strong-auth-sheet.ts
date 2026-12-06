import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { TextField } from '../../../../shared/ui/text-field/text-field';

/**
 * Password confirmation for sensitive account actions (`strong_auth_required`). Put one in the page and wrap the
 * write in `run()`: when the server asks for a recent confirmation, the sheet asks for the password, calls
 * `POST /auth/strong-auth` and retries the write once.
 *
 * @example
 * <mu-strong-auth-sheet #auth />
 * const result = await this.auth().run(() => this.api.putShares(id, shares));
 * if (result === undefined) return; // cancelled
 */
@Component({
  selector: 'mu-strong-auth-sheet',
  imports: [BottomSheet, TextField, Button],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Conferma la tua identità" (closed)="onClosed()">
      <p class="mu-body-m mu-text-variant text">Per questa operazione serve la tua password.</p>
      <mu-text-field
        label="Password"
        type="password"
        autocomplete="current-password"
        leadingIcon="lock"
        [error]="error()"
        [(value)]="password"
        (enter)="confirm()"
      />
      <ng-container actions>
        <button mu-button="outlined" size="m" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" [disabled]="busy() || !password()" (click)="confirm()">Conferma</button>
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
export class StrongAuthSheet {
  private readonly session = inject(SessionService);

  protected readonly open = signal(false);
  protected readonly password = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  private resolve: ((confirmed: boolean) => void) | null = null;

  /**
   * Run `action`; if it fails with `strong_auth_required`, ask for the password and retry once.
   * Resolves to `undefined` when the user cancels. Other errors are rethrown.
   */
  async run<T>(action: () => Promise<T>): Promise<T | undefined> {
    try {
      return await action();
    } catch (err) {
      if (!(err instanceof ApiError) || !err.needsStrongAuth) throw err;
      if (!(await this.ask())) return undefined;
      return action();
    }
  }

  /** Open the sheet; resolves true once the password is confirmed, false if the sheet is dismissed. */
  ask(): Promise<boolean> {
    this.resolve?.(false);
    this.password.set('');
    this.error.set(null);
    this.open.set(true);
    return new Promise((resolve) => (this.resolve = resolve));
  }

  protected async confirm(): Promise<void> {
    if (this.busy() || !this.password()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.session.strongAuth({ password: this.password() });
      this.finish(true);
    } catch (err) {
      const e = ApiError.from(err);
      this.error.set(e.message === 'invalid_credentials' ? 'Password non corretta' : errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected onClosed(): void {
    this.finish(false);
  }

  private finish(confirmed: boolean): void {
    const resolve = this.resolve;
    this.resolve = null;
    this.open.set(false);
    resolve?.(confirmed);
  }
}
