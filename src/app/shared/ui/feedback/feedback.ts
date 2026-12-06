import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { IconButton } from '../icon-button/icon-button';

export type FeedbackValue = 'up' | 'down' | null;

/**
 * "Ti è stato utile?" thumbs up / down pair (7.5 outlined, 7.8 tonal). The two 40px
 * toggle icon buttons are mutually exclusive; clicking the active one clears the vote.
 *
 * @example
 * <mu-feedback [(value)]="vote" />
 * <mu-feedback label="Ti è stato utile?" variant="tonal" [(value)]="vote" />
 */
@Component({
  selector: 'mu-feedback',
  imports: [IconButton],
  template: `
    @if (label(); as text) {
      <span class="text">{{ text }}</span>
    }
    <span class="pair" role="group" [attr.aria-label]="label() ?? 'Valuta'">
      <button
        [mu-icon-button]="value() === 'up' ? 'filled' : variant()"
        icon="thumb_up"
        label="Utile"
        toggle
        [size]="40"
        [selected]="value() === 'up'"
        (click)="set('up')"
      ></button>
      <button
        [mu-icon-button]="value() === 'down' ? 'filled' : variant()"
        icon="thumb_down"
        label="Non utile"
        toggle
        [size]="40"
        [selected]="value() === 'down'"
        (click)="set('down')"
      ></button>
    </span>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .text {
      flex: 1 1 auto;
      font-size: 14px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface);
    }
    .pair {
      display: inline-flex;
      gap: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Feedback {
  /** Current vote (two-way bindable). */
  readonly value = model<FeedbackValue>(null);
  /** Optional question shown on the left. */
  readonly label = input<string>();
  /** Unselected look of the two buttons. */
  readonly variant = input<'outlined' | 'tonal' | 'standard'>('outlined');

  protected set(v: 'up' | 'down'): void {
    this.value.set(this.value() === v ? null : v);
  }
}
