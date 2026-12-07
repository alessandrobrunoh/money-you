import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../core/api/api-error';
import { SessionService } from '../../../core/auth/session';
import { ActionHint } from '../action-hint/action-hint';
import { BottomSheet } from '../bottom-sheet/bottom-sheet';
import { Button } from '../button/button';
import { CodeInput } from '../code-input/code-input';
import { TextField } from '../text-field/text-field';

/**
 * Step-up confirmation for sensitive actions (D8). When the server answers `strong_auth_required`, the sheet asks
 * for the password — or, when two-step verification is on, a 6-digit code from the authenticator app (the password
 * stays one tap away) — calls `POST /auth/strong-auth` and the action is retried once. Put one in the page and wrap
 * the write in `run()`.
 *
 * @example
 * <mu-strong-auth-sheet title="Conferma la firma" message="Per firmare un piano serve la tua password." />
 * private readonly auth = viewChild.required(StrongAuthSheet);
 * const result = await this.auth().run(() => this.api.approve(account, id));
 * if (result === undefined) return; // cancelled
 */
@Component({
  selector: 'mu-strong-auth-sheet',
  imports: [ActionHint, BottomSheet, CodeInput, TextField, Button],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="title()" (closed)="onClosed()">
      @if (mode() === 'code') {
        <p class="mu-body-m mu-text-variant text">Inserisci il codice a 6 cifre dell'app authenticator.</p>
        <mu-code-input
          label="Codice dell'app authenticator"
          [error]="!!error()"
          [disabled]="busy()"
          [(value)]="code"
          (valueChange)="error.set(null)"
          (complete)="confirm()"
        />
        @if (error()) {
          <p class="mu-body-s error" role="alert">{{ error() }}</p>
        }
        <button mu-button="text" size="s" type="button" class="switch" (click)="useMode('password')">Usa la password</button>
      } @else {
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
        @if (totpEnabled()) {
          <button mu-button="text" size="s" type="button" class="switch" (click)="useMode('code')">Usa il codice dell'app</button>
        }
      }
      <mu-action-hint #hint [text]="reason()" />
      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button
          mu-button
          size="m"
          type="button"
          [reason]="reason()"
          [disabled]="busy()"
          [attr.aria-describedby]="hint.id"
          (blocked)="hint.flash()"
          (click)="confirm()"
        >
          Conferma
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .text,
    .error {
      margin: 0;
    }
    .error {
      color: var(--mu-error);
    }
    .switch {
      align-self: flex-start;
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
  protected readonly code = signal('');
  protected readonly mode = signal<'password' | 'code'>('password');
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly totpEnabled = computed(() => this.session.me()?.user.totpEnabled ?? false);
  protected readonly ready = computed(() => (this.mode() === 'code' ? this.code().length === 6 : !!this.password()));
  /** Why "Conferma" can't run yet. */
  protected readonly reason = computed(() =>
    this.ready() ? '' : this.mode() === 'code' ? 'Inserisci le 6 cifre del codice' : 'Inserisci la password',
  );
  private resolve: ((confirmed: boolean) => void) | null = null;

  /**
   * Run `action`; if it fails with `strong_auth_required`, ask for the password (or code) and retry once.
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

  /** Open the sheet; resolves true once the identity is confirmed, false if the sheet is dismissed. */
  ask(): Promise<boolean> {
    this.resolve?.(false);
    this.password.set('');
    this.code.set('');
    this.mode.set(this.totpEnabled() ? 'code' : 'password');
    this.error.set(null);
    this.open.set(true);
    return new Promise((resolve) => (this.resolve = resolve));
  }

  protected useMode(mode: 'password' | 'code'): void {
    this.mode.set(mode);
    this.error.set(null);
  }

  protected async confirm(): Promise<void> {
    if (this.busy() || !this.ready()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.session.strongAuth(this.mode() === 'code' ? { code: this.code() } : { password: this.password() });
      this.finish(true);
    } catch (err) {
      const e = ApiError.from(err);
      const wrong = e.status === 403 && e.message === 'invalid_credentials';
      this.error.set(wrong && this.mode() === 'code' ? 'Codice non valido. Riprova.' : errorMessage(err));
      if (this.mode() === 'code') this.code.set('');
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
