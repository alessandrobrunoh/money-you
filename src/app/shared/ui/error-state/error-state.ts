import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../../core/api/api-error';
import { Button } from '../button/button';
import { Callout } from '../callout/callout';
import { Icon } from '../icon/icon';

/** What went wrong, as the user should read it. */
export type ErrorKind = 'offline' | 'not-found' | 'forbidden' | 'failed';

/** Classify any error (ApiError, HttpErrorResponse, Error, string). A 400 on a resource id counts as not found. */
export function errorKind(err: unknown): ErrorKind {
  const e = ApiError.from(err);
  if (e.code === 'network' || globalThis.navigator?.onLine === false) return 'offline';
  if (e.status === 404 || e.code === 'not_found' || e.status === 400) return 'not-found';
  if (e.status === 403 && !e.needsStrongAuth) return 'forbidden';
  return 'failed';
}

const COPY: Record<ErrorKind, { icon: string; title: string; text: string }> = {
  offline: { icon: 'cloud_off', title: 'Sei offline', text: 'Controlla la connessione e riprova.' },
  'not-found': {
    icon: 'search_off',
    title: 'Non trovato',
    text: 'Potrebbe essere stato eliminato, oppure il link non è più valido.',
  },
  forbidden: {
    icon: 'lock',
    title: 'Non hai accesso',
    text: 'Su questo conto il tuo ruolo non lo permette. Chiedi a chi lo gestisce.',
  },
  failed: {
    icon: 'error',
    title: 'Non è stato possibile caricare',
    text: 'Riprova tra poco. Se continua, ricarica l’app.',
  },
};

/**
 * The state to show when loading fails (S12): says *what* failed, offers "Riprova" when retrying can help (offline,
 * server error) and a way back when it can't (not found, no access). Pass the raw error: the copy follows its kind.
 *
 * - `layout="page"` (default): centred icon, title, text and actions, in place of the whole screen content
 *   (a detail screen whose object failed to load).
 * - `layout="inline"`: an error callout with the actions, for one section of a screen that otherwise works
 *   (a list on a dashboard).
 *
 * Always bind `(retry)` (reload the resource); hide the button with `[retryable]="false"` if nothing can be retried.
 *
 * @example
 * <mu-error-state [error]="runRes.error()" notFoundTitle="Esecuzione non trovata" backLink="/agent"
 *   backLabel="Torna all'agente" (retry)="runRes.reload()" />
 * <mu-error-state layout="inline" [error]="store.error()" title="Obiettivi non disponibili" (retry)="store.reload()" />
 */
@Component({
  selector: 'mu-error-state',
  imports: [RouterLink, Button, Callout, Icon],
  template: `
    @if (layout() === 'inline') {
      <mu-callout tone="error" [icon]="copy().icon" [title]="copy().title">
        {{ copy().text }}
        <ng-container actions>
          @if (backLink() && !showRetry()) {
            <a mu-button="text" [routerLink]="backLink()">{{ backLabel() }}</a>
          }
          @if (showRetry()) {
            <button mu-button="text" type="button" icon="refresh" (click)="retry.emit()">Riprova</button>
          }
        </ng-container>
      </mu-callout>
    } @else {
      <div class="badge" aria-hidden="true"><mu-icon [name]="copy().icon" [size]="32" /></div>
      <h2 class="mu-title-l title">{{ copy().title }}</h2>
      <p class="mu-body-m mu-text-variant text">{{ copy().text }}</p>
      <div class="actions">
        @if (showRetry()) {
          <button mu-button="tonal" size="m" type="button" icon="refresh" (click)="retry.emit()">Riprova</button>
        }
        @if (backLink(); as link) {
          <!-- The screen failed to load: leaving it replaces its history entry instead of stacking another. -->
          @if (showRetry()) {
            <a mu-button="text" size="m" [routerLink]="link" [replaceUrl]="true">{{ backLabel() }}</a>
          } @else {
            <a mu-button="tonal" size="m" [routerLink]="link" [replaceUrl]="true">{{ backLabel() }}</a>
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    :host(.page) {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 40px 16px 24px;
      text-align: center;
    }
    .badge {
      display: grid;
      place-items: center;
      width: 72px;
      height: 72px;
      margin-bottom: 8px;
      border-radius: 28px;
      background: var(--mu-surface-container-high);
      color: var(--mu-on-surface-variant);
    }
    .title,
    .text {
      margin: 0;
      max-width: 32ch;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin-top: 16px;
    }
  `,
  host: {
    role: 'alert',
    '[class.page]': 'layout() === "page"',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ErrorState {
  /** The error: an ApiError, HttpErrorResponse (`resource.error()`), Error or message. */
  readonly error = input.required<unknown>();
  /** Title for a failure that isn't "not found" / offline / forbidden: name what failed ("Obiettivi non disponibili"). */
  readonly title = input<string>();
  /** Title when the object doesn't exist ("Esecuzione non trovata", "Piano non trovato"). */
  readonly notFoundTitle = input<string>();
  /** Text when the object doesn't exist. */
  readonly notFoundText = input<string>();
  /** Where "back" goes (shown for not found / forbidden, and next to "Riprova"). */
  readonly backLink = input<string>();
  readonly backLabel = input('Torna indietro');
  /** Whole-screen (`page`) or one section (`inline`, an error callout). */
  readonly layout = input<'page' | 'inline'>('page');
  /** Offer "Riprova" when the kind can be retried (offline, server error). */
  readonly retryable = input(true, { transform: booleanAttribute });
  /** "Riprova" pressed: reload whatever failed. */
  readonly retry = output<void>();

  readonly kind = computed(() => errorKind(this.error()));
  protected readonly showRetry = computed(() => this.retryable() && (this.kind() === 'offline' || this.kind() === 'failed'));
  protected readonly copy = computed(() => {
    const kind = this.kind();
    const base = COPY[kind];
    if (kind === 'not-found') {
      return { ...base, title: this.notFoundTitle() ?? base.title, text: this.notFoundText() ?? base.text };
    }
    if (kind === 'failed') return { ...base, title: this.title() ?? base.title };
    if (kind === 'offline' && ApiError.from(this.error()).offline === 'uncached') {
      return { ...base, text: 'Questi dati non sono ancora salvati sul dispositivo: aprili una volta online per vederli anche offline.' };
    }
    return base;
  });
}
