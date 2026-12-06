import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ChartSegment } from '../core/chart-types';
import { formatPercent, share } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';

/**
 * Horizontal part-to-whole bar: rounded segments separated by gaps (3.3 platforms,
 * 5.2 "Dove vanno", 5.4, 5.5, 8.2 "Di chi è"). Fills the container width.
 *
 * @example
 * <mu-stacked-bar [segments]="[
 *   { value: 7116, color: 'var(--mu-primary)', label: 'Trade Republic' },
 *   { value: 4620, color: 'var(--mu-inverse-surface)', label: 'Revolut' },
 *   { value: 786, color: 'var(--mu-tertiary)', label: 'Kraken' },
 * ]" />
 *
 * <!-- partially filled: remainder shown as track -->
 * <mu-stacked-bar [height]="16" [max]="100" trackColor="rgb(255 255 255 / 60%)" [segments]="…" />
 */
@Component({
  selector: 'mu-stacked-bar',
  template: `
    <div class="mu-stack__bar" [style.height.px]="height()" [style.gap.px]="gap()">
      @for (s of parts(); track $index) {
        <span
          class="mu-stack__seg"
          [style.flex-grow]="s.value"
          [style.background]="s.color"
          [style.border-radius.px]="radius() ?? height() / 2"
          [style.min-width.px]="Math.min(4, height())"
        ></span>
      }
    </div>
  `,
  styleUrl: './stacked-bar.scss',
  host: {
    role: 'img',
    '[attr.aria-label]': 'label()',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StackedBar {
  protected readonly enter = injectChartEntrance();

  /** Segments, left to right. Values are relative. */
  readonly segments = input.required<readonly ChartSegment[]>();
  /** Bar height in px (mockups: 14, 16, 20). */
  readonly height = input(14);
  /** Gap between segments in px (mockups: 3, 4 on 20px bars). */
  readonly gap = input(3);
  /** Segment corner radius in px. Default 6 (mockups); `undefined` → fully rounded. */
  readonly radius = input<number | undefined>(6);
  /** Optional full scale: when segments sum to less, the rest is drawn as track. */
  readonly max = input<number | undefined>(undefined);
  /** Colour of the unfilled remainder (with `max`). */
  readonly trackColor = input('var(--mu-secondary-container)');
  /** Accessible description. Default: `label percent` list. */
  readonly ariaLabel = input<string | undefined>(undefined);

  protected readonly Math = Math;

  private readonly total = computed(() => this.segments().reduce((s, x) => s + Math.max(0, x.value), 0));

  protected readonly parts = computed(() => {
    const parts = this.segments()
      .filter((s) => s.value > 0)
      .map((s) => ({ value: s.value, color: s.color }));
    const max = this.max();
    if (max !== undefined && max > this.total()) parts.push({ value: max - this.total(), color: this.trackColor() });
    return parts;
  });

  protected readonly label = computed(() => {
    const explicit = this.ariaLabel();
    if (explicit) return explicit;
    const whole = Math.max(this.total(), this.max() ?? 0);
    return `Ripartizione: ${this.segments()
      .map((s) => `${s.label ?? ''} ${formatPercent(share(s.value, whole))}`.trim())
      .join(', ')}`;
  });
}
