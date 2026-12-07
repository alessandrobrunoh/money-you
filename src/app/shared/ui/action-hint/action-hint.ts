import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { Icon } from '../icon/icon';

let nextId = 0;

/**
 * Says why an action can't run yet, next to the button that is disabled with a `reason` (S8: a greyed-out button
 * alone never explains itself). Quiet helper text while the reason holds; `flash()` (wire it to the button's
 * `(blocked)`) tints it and announces it again for screen readers. Renders nothing when `text` is empty.
 *
 * Put it right above or below the action. Point the button at it with `[attr.aria-describedby]="hint.id"` so the
 * reason is read when the button gets focus.
 *
 * @example
 * <mu-action-hint #hint [text]="missing()" />
 * <button mu-button size="m" [reason]="missing()" (blocked)="hint.flash()" [attr.aria-describedby]="hint.id"
 *   (click)="save()">Crea categoria</button>
 */
@Component({
  selector: 'mu-action-hint',
  imports: [Icon],
  template: `
    @if (text()) {
      <mu-icon name="info" [size]="16" />
      <!-- a fresh node on every flash, so the live region reads the same text again -->
      @for (n of [nonce()]; track n) {
        <span>{{ text() }}</span>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      margin: 0;
      font-size: 12px;
      line-height: 16px;
      letter-spacing: 0.3px;
      color: var(--mu-on-surface-variant);
      text-align: center;
      transition: color var(--mu-dur-short) linear;
    }
    :host(.empty) {
      display: none;
    }
    mu-icon {
      flex-shrink: 0;
    }
    :host(.flash) {
      color: var(--mu-primary);
      animation: mu-hint-nudge var(--mu-dur-medium) var(--mu-ease-spring);
    }
    @keyframes mu-hint-nudge {
      25% {
        transform: translateX(-4px);
      }
      75% {
        transform: translateX(4px);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host(.flash) {
        animation: none;
      }
    }
  `,
  host: {
    '[id]': 'id',
    role: 'status',
    'aria-live': 'polite',
    '[class.empty]': '!text()',
    '[class.flash]': 'flashing()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActionHint {
  /** The reason; empty hides the hint. Use the same value as the button's `reason`. */
  readonly text = input<string | null | undefined>();
  /** Element id, for the button's `aria-describedby`. */
  readonly id = `mu-action-hint-${nextId++}`;

  protected readonly flashing = signal(false);
  protected readonly nonce = signal(0);
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** Draw attention to the reason (call on the button's `(blocked)`). */
  flash(): void {
    clearTimeout(this.timer);
    this.flashing.set(false);
    this.nonce.update((n) => n + 1);
    // next frame, so a second press restarts the nudge
    requestAnimationFrame(() => {
      this.flashing.set(true);
      this.timer = setTimeout(() => this.flashing.set(false), 1600);
    });
  }
}
