import { ChangeDetectionStrategy, Component, computed, inject, input, model, output, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService, TotpSetup } from '../../../../core/auth/session';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { CodeInput } from '../../../../shared/ui/code-input/code-input';
import { copyText } from '../../data/clipboard';

/**
 * 1.8 two-step enrolment: shows the new secret (grouped by 4, for manual entry) and the `otpauth://` URI as text
 * with copy actions and an "open in the app" link (no QR library in the app), then asks for the first code
 * (`POST /auth/totp/confirm`) and emits the recovery codes.
 *
 * @example <mu-totp-setup-sheet [(open)]="setupOpen" [setup]="setup()" (enabled)="showCodes($event)" />
 */
@Component({
  selector: 'mu-totp-setup-sheet',
  imports: [BottomSheet, Button, CodeInput],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Attiva la verifica in due passaggi" (closed)="reset()">
      @if (setup(); as s) {
        <p class="mu-body-m mu-text-variant text">
          1. Aggiungi Money You alla tua app authenticator (Google Authenticator, 1Password, Authy…) con la chiave qui
          sotto, oppure apri il link sul telefono.
        </p>
        <div class="secret" aria-label="Chiave segreta">
          <code class="secret-value">{{ grouped() }}</code>
          <button mu-button="tonal" size="s" type="button" icon="content_copy" (click)="copy('secret', s.secret)">
            {{ copied() === 'secret' ? 'Copiata' : 'Copia' }}
          </button>
        </div>
        <details class="uri">
          <summary>Mostra il link otpauth</summary>
          <code class="uri-value">{{ s.otpauthUri }}</code>
          <div class="uri-actions">
            <button mu-button="text" size="s" type="button" icon="content_copy" (click)="copy('uri', s.otpauthUri)">
              {{ copied() === 'uri' ? 'Copiato' : 'Copia link' }}
            </button>
            <a mu-button="text" size="s" icon="open_in_new" [href]="s.otpauthUri">Apri nell'app</a>
          </div>
        </details>
        <p class="mu-body-m mu-text-variant text">2. Inserisci il codice a {{ s.digits }} cifre che compare nell'app.</p>
        <mu-code-input
          label="Codice dell'app authenticator"
          [length]="s.digits"
          [error]="!!error()"
          [disabled]="busy()"
          [(value)]="code"
          (valueChange)="error.set(null)"
          (complete)="confirm()"
        />
        @if (error()) {
          <p class="mu-body-s error" role="alert">{{ error() }}</p>
        }
      }
      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" type="button" [disabled]="busy() || !complete()" (click)="confirm()">Attiva</button>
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
    .secret {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 12px 12px 12px 16px;
      border-radius: 16px;
      background: var(--mu-surface-container-highest, var(--mu-secondary-container));
    }
    .secret-value {
      flex: 1 1 auto;
      min-width: 0;
      font-family: ui-monospace, 'SF Mono', Menlo, monospace;
      font-size: 16px;
      line-height: 24px;
      letter-spacing: 0.5px;
      word-spacing: 4px;
      overflow-wrap: anywhere;
      user-select: all;
      color: var(--mu-on-surface);
    }
    .uri summary {
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
      color: var(--mu-primary);
      padding: 4px 0;
    }
    .uri-value {
      display: block;
      margin-top: 8px;
      font-family: ui-monospace, 'SF Mono', Menlo, monospace;
      font-size: 12px;
      line-height: 16px;
      overflow-wrap: anywhere;
      user-select: all;
      color: var(--mu-on-surface-variant);
    }
    .uri-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 4px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TotpSetupSheet {
  private readonly session = inject(SessionService);

  readonly open = model(false);
  /** Result of `POST /auth/totp/setup`. */
  readonly setup = input<TotpSetup | null>(null);
  /** Two-step verification is on: the recovery codes to show once. */
  readonly enabled = output<string[]>();

  protected readonly code = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly copied = signal<'secret' | 'uri' | null>(null);

  protected readonly grouped = computed(() => (this.setup()?.secret.match(/.{1,4}/g) ?? []).join(' '));
  protected readonly complete = computed(() => this.code().length === (this.setup()?.digits ?? 6));

  protected async copy(which: 'secret' | 'uri', text: string): Promise<void> {
    if (await copyText(text)) this.copied.set(which);
  }

  protected async confirm(): Promise<void> {
    if (this.busy() || !this.complete()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const codes = await this.session.totpConfirm(this.code());
      this.open.set(false);
      this.enabled.emit(codes);
    } catch (err) {
      const e = ApiError.from(err);
      this.error.set(e.status === 403 ? 'Codice non valido. Controlla che l\'ora del telefono sia giusta e riprova.' : errorMessage(err));
      this.code.set('');
    } finally {
      this.busy.set(false);
    }
  }

  protected reset(): void {
    this.code.set('');
    this.error.set(null);
    this.copied.set(null);
  }
}
