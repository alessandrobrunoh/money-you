import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { injectChartEntrance } from '../core/entrance';

/**
 * Discrete progress made of equal pills (5.3 loan: "22 rate pagate su 60", drawn as 30
 * pills). Outer ends fully rounded, inner corners slightly rounded. Fills the width.
 *
 * @example
 * <mu-segmented-progress [segments]="30" [filled]="11" trackColor="rgb(255 255 255 / 60%)"
 *   ariaLabel="Rate pagate" valueText="22 rate pagate su 60" />
 */
@Component({
  selector: 'mu-segmented-progress',
  template: `
    @for (s of pills(); track $index) {
      <span
        class="mu-seg__pill"
        [style.height.px]="height()"
        [style.background]="s.on ? color() : trackColor()"
        [style.border-radius]="s.radius"
        [style.animation-delay.ms]="$index * 12"
      ></span>
    }
  `,
  styleUrl: './segmented-progress.scss',
  host: {
    role: 'progressbar',
    'aria-valuemin': '0',
    '[attr.aria-valuemax]': 'segments()',
    '[attr.aria-valuenow]': 'filled()',
    '[attr.aria-valuetext]': 'valueText() ?? null',
    '[attr.aria-label]': 'ariaLabel() ?? null',
    '[style.gap.px]': 'gap()',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SegmentedProgress {
  protected readonly enter = injectChartEntrance();

  /** Total number of pills. */
  readonly segments = input.required<number>();
  /** Number of filled pills (from the left). */
  readonly filled = input.required<number>();
  /** Pill height in px. */
  readonly height = input(14);
  /** Gap between pills in px. */
  readonly gap = input(2);
  /** Corner radius where pills meet, in px. */
  readonly innerRadius = input(2);
  /** Filled colour. */
  readonly color = input('var(--mu-primary)');
  /** Empty colour. */
  readonly trackColor = input('var(--mu-secondary-container)');
  /** Accessible name. */
  readonly ariaLabel = input<string | undefined>(undefined);
  /** Accessible value text, e.g. "22 rate pagate su 60". */
  readonly valueText = input<string | undefined>(undefined);

  protected readonly pills = computed(() => {
    const n = Math.max(0, Math.round(this.segments()));
    const outer = `${this.height() / 2}px`;
    const inner = `${this.innerRadius()}px`;
    return Array.from({ length: n }, (_, i) => {
      const left = i === 0 ? outer : inner;
      const right = i === n - 1 ? outer : inner;
      return { on: i < this.filled(), radius: `${left} ${right} ${right} ${left}` };
    });
  });
}
