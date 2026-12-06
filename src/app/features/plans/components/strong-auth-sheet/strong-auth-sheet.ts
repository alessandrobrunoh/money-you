import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { TextField } from '../../../../shared/ui/text-field/text-field';

/**
 * Password step-up for plan signatures (D8): the server answers `strong_auth_required` and the page asks for the
 * password here, then retries. Use through {@link withStrongAuth}.
 *
 * @example
 * <mu-strong-auth-sheet #auth />
 * const result = await withStrongAuth(this.auth(), () => this.api.approve(account, id));
 */
@Component({
  selector: 'mu-strong-auth-sheet',
  imports: [BottomSheet, Button, Callout, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Conferma la firma" (closed)="onClosed()">
      <mu-callout tone="lowest" size="s" icon="lock">
        Per firmare un piano serve la password del tuo account.
      </mu-callout>
      <mu-text-field
        label="Password"
        type="password"
        autocomplete="current-password"
        leadingIcon="lock"
        [error]="error()"
        [(value)]="password"
        (enter)="confirmPassword()"
      />
      <ng-container actions>
        <button mu-button="text" type="button" (click)="open.set(false)">Annulla</button>
        <button mu-button type="button" icon="verified_user" [disabled]="busy() || !password()" (click)="confirmPassword()">
          Conferma
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StrongAuthSheet {
  private readonly session = inject(SessionService);

  protected readonly open = signal(false);
  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  private resolve: ((ok: boolean) => void) | null = null;

  /** Opens the sheet; resolves `true` once the password is accepted, `false` if the user closes it. */
  confirm(): Promise<boolean> {
    this.password.set('');
    this.error.set(null);
    this.open.set(true);
    return new Promise((resolve) => (this.resolve = resolve));
  }

  protected async confirmPassword(): Promise<void> {
    if (this.busy() || !this.password()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.session.strongAuth({ password: this.password() });
      this.finish(true);
      this.open.set(false);
    } catch (err) {
      const e = ApiError.from(err);
      this.error.set(e.status === 401 || e.status === 403 ? 'Password non corretta.' : errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected onClosed(): void {
    this.password.set('');
    this.finish(false);
  }

  private finish(ok: boolean): void {
    this.resolve?.(ok);
    this.resolve = null;
  }
}

/**
 * Runs `action`; when the server asks for strong auth, asks for the password and retries once.
 * Resolves `undefined` if the user cancels the password step. Other errors are thrown.
 */
export async function withStrongAuth<T>(sheet: StrongAuthSheet, action: () => Promise<T>): Promise<T | undefined> {
  try {
    return await action();
  } catch (err) {
    if (!ApiError.from(err).needsStrongAuth) throw err;
    if (!(await sheet.confirm())) return undefined;
    return action();
  }
}
