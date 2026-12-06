import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../core/api/api-error';
import { SessionService } from '../../../core/auth/session';
import { BottomSheet } from '../bottom-sheet/bottom-sheet';
import { Button } from '../button/button';
import { TextField } from '../text-field/text-field';

/**
 * Password step-up for sensitive actions (D8). When the server answers `strong_auth_required`, the sheet asks for
 * the password, calls `POST /auth/strong-auth` and the action is retried once. Put one in the page and wrap the
 * write in `run()`.
 *
 * @example
 * <mu-strong-auth-sheet title="Conferma la firma" message="Per firmare un piano serve la tua password." />
 * private readonly auth = viewChild.required(StrongAuthSheet);
 * const result = await this.auth().run(() => this.api.approve(account, id));
 * if (result === undefined) return; // cancelled
 */
@Component({
  selector: 'mu-strong-auth-sheet',
  imports: [BottomSheet, TextField, Button],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="title()" (closed)="onClosed()">
      <p class="mu-body-m mu-text-variant text">{{ message() }}</p>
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
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" type="button" [disabled]="busy() || !password()" (click)="confirm()">
          Conferma
        </button>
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

  readonly title = input('Conferma la tua identità');
  readonly message = input('Per questa operazione serve la tua password.');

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
      if (!ApiError.from(err).needsStrongAuth) throw err;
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
      this.error.set(errorMessage(err));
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

/** Same as `sheet.run(action)`, for call sites that keep the sheet in a variable. */
export function withStrongAuth<T>(sheet: StrongAuthSheet, action: () => Promise<T>): Promise<T | undefined> {
  return sheet.run(action);
}
