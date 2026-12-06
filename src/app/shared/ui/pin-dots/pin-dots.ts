import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';

/**
 * PIN progress dots (1.7): empty dots are 14px outlined circles; entered digits become
 * 20px primary expressive shapes. The newest digit pops in as a circle and the earlier
 * ones settle into the "cookie" shape. `error` turns them red and shakes the row.
 *
 * @example
 * <mu-pin-dots [length]="6" [filled]="pin().length" />
 */
@Component({
  selector: 'mu-pin-dots',
  template: `
    @for (i of slots(); track i) {
      <span class="dot" [class.filled]="i < filled()" [class.newest]="i === filled() - 1"></span>
    }
  `,
  styleUrl: './pin-dots.scss',
  host: {
    role: 'img',
    '[attr.aria-label]': 'filled() + " di " + length() + " cifre inserite"',
    '[class.error]': 'error()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PinDots {
  /** Total number of digits. */
  readonly length = input(6);
  /** Digits entered so far. */
  readonly filled = input(0);
  /** Wrong PIN feedback. */
  readonly error = input(false, { transform: booleanAttribute });

  protected readonly slots = computed(() => Array.from({ length: this.length() }, (_, i) => i));
}
