import { ChangeDetectionStrategy, Component, Injectable, booleanAttribute, inject, input, signal } from '@angular/core';

export interface SnackbarOptions {
  /** Label of the optional action button ("Annulla", "Apri"). */
  action?: string;
  /** Runs when the action is tapped; the snackbar then hides. */
  onAction?: () => void;
  /** How long it stays, in ms. Default 4000, or 6000 with an action. */
  duration?: number;
}

interface SnackbarMessage extends SnackbarOptions {
  id: number;
  text: string;
}

/**
 * Short confirmation at the bottom of the screen ("Conto chiuso", "Richiesta inviata"). One message at a time: a new
 * one replaces the current one. It survives navigation, so a page can confirm an action and then leave.
 *
 * The shell draws the snackbar (`<mu-snackbar-host>` in `app.html`); pages only inject the service.
 *
 * @example
 * private readonly snackbar = inject(Snackbar);
 * this.snackbar.show('Conto chiuso');
 * this.snackbar.show('Invito annullato', { action: 'Annulla', onAction: () => this.restore() });
 */
@Injectable({ providedIn: 'root' })
export class Snackbar {
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** The message on screen, if any. */
  readonly current = signal<SnackbarMessage | null>(null);

  show(text: string, options: SnackbarOptions = {}): void {
    clearTimeout(this.timer);
    const message: SnackbarMessage = { ...options, text, id: ++this.seq };
    this.current.set(message);
    this.timer = setTimeout(() => this.dismiss(message.id), options.duration ?? (options.action ? 6000 : 4000));
  }

  /** Hide the current message (or only message `id`, if it is still the one shown). */
  dismiss(id?: number): void {
    if (id !== undefined && this.current()?.id !== id) return;
    clearTimeout(this.timer);
    this.current.set(null);
  }
}

/**
 * M3 snackbar surface: inverse-surface, 4px corners, 14px text and an optional inverse-primary text action. Fixed to
 * the bottom of the app frame, above the navigation bar when the screen shows it. The host is a polite live region,
 * so screen readers announce each message.
 */
@Component({
  selector: 'mu-snackbar-host',
  template: `
    @if (snackbar.current(); as m) {
      <div class="snackbar">
        <span class="text">{{ m.text }}</span>
        @if (m.action) {
          <button type="button" class="action" (click)="act(m.id, m.onAction)">{{ m.action }}</button>
        }
      </div>
    }
  `,
  styles: `
    @use '../state-layer/state-layer' as sl;

    :host {
      position: fixed;
      left: 50%;
      bottom: calc(16px + env(safe-area-inset-bottom));
      z-index: 30;
      width: min(100vw, var(--mu-frame-width));
      padding: 0 16px;
      box-sizing: border-box;
      transform: translateX(-50%);
      pointer-events: none;
    }
    :host(.above-nav) {
      bottom: calc(var(--mu-nav-height) + 8px + env(safe-area-inset-bottom));
    }
    .snackbar {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 48px;
      padding: 6px 8px 6px 16px;
      border-radius: var(--mu-radius-xs);
      background: var(--mu-inverse-surface);
      color: var(--mu-inverse-on-surface);
      box-shadow: var(--mu-elevation-3);
      pointer-events: auto;
      animation: snackbar-in var(--mu-dur-medium) var(--mu-ease-emphasized);
    }
    .text {
      flex: 1 1 auto;
      min-width: 0;
      padding: 8px 0;
      font-size: 14px;
      line-height: 20px;
      letter-spacing: 0.25px;
    }
    .action {
      @include sl.button-reset;
      @include sl.state-layer;

      flex-shrink: 0;
      height: 40px;
      padding: 0 12px;
      border-radius: var(--mu-radius-full);
      color: var(--mu-inverse-primary);
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 0.1px;
    }
    @keyframes snackbar-in {
      from {
        opacity: 0;
        transform: translateY(12px);
      }
    }
  `,
  host: {
    'aria-live': 'polite',
    '[class.above-nav]': 'aboveNav()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SnackbarHost {
  protected readonly snackbar = inject(Snackbar);

  /** Lift the snackbar above the bottom navigation bar. */
  readonly aboveNav = input(false, { transform: booleanAttribute });

  protected act(id: number, run: (() => void) | undefined): void {
    this.snackbar.dismiss(id);
    run?.();
  }
}
