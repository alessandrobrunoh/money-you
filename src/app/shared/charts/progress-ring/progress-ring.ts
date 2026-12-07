import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { formatPercent } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';
import { arcPath, clamp, pxToDeg, wavyArcPath } from '../core/geometry';

/**
 * Determinate circular progress (M3 / M3 Expressive). Flat by default — like the mockups'
 * rings (2.3 "94/100", 4.4 "89%", 6.3, 8.2 goals) — or `wavy` for the expressive variant.
 * Anything projected inside is centred in the ring.
 *
 * @example
 * <mu-progress-ring [value]="94" [size]="96" [thickness]="7.68" trackColor="var(--mu-tint-track)">
 *   <span class="mu-headline-s">94</span>
 *   <span class="mu-body-s mu-text-variant">/ 100</span>
 * </mu-progress-ring>
 *
 * <!-- expressive: wavy indicator, rounded caps, gap before the track -->
 * <mu-progress-ring [value]="62" [size]="200" [thickness]="10" wavy rounded [gap]="6" />
 */
@Component({
  selector: 'mu-progress-ring',
  templateUrl: './progress-ring.html',
  styleUrl: './progress-ring.scss',
  host: {
    '[class.mu-enter]': 'enter()',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgressRing {
  protected readonly enter = injectChartEntrance();

  /** Current value, between 0 and `max`. */
  readonly value = input.required<number>();
  /** Full-scale value. */
  readonly max = input(100);
  /** Outer diameter in px. */
  readonly size = input(48);
  /** Stroke thickness in px. Default: 8% of `size` (min 3), as in most mockup rings. */
  readonly thickness = input<number | undefined>(undefined);
  /** Indicator colour. */
  readonly color = input('var(--mu-primary)');
  /** Track colour (on tinted cards `var(--mu-tint-track)` / `var(--mu-tint-glass)`, which adapt to dark mode). */
  readonly trackColor = input('var(--mu-secondary-container)');
  /** Hide the track entirely. */
  readonly hideTrack = input(false, { transform: booleanAttribute });
  /** Visual gap in px between the indicator ends and the track (M3 Expressive uses ~4). */
  readonly gap = input(0);
  /** Rounded stroke caps (M3 Expressive). The mockups use flat (butt) caps. */
  readonly rounded = input(false, { transform: booleanAttribute });
  /** Wavy indicator (M3 Expressive). The track stays flat. */
  readonly wavy = input(false, { transform: booleanAttribute });
  /** Wave amplitude in px (wavy only). Default: 30% of the thickness, min 1.2. */
  readonly amplitude = input<number | undefined>(undefined);
  /** Target wavelength in px along the circle (wavy only), rounded to whole waves. Default: 3.4 × thickness, min 16. */
  readonly wavelength = input<number | undefined>(undefined);
  /** Where 0 sits, in degrees clockwise from 12 o'clock. */
  readonly startAngle = input(0);
  /** Accessible name, e.g. "Aderenza al piano". */
  readonly ariaLabel = input<string | undefined>(undefined);
  /** Accessible value text. Default: the percentage. */
  readonly valueText = input<string | undefined>(undefined);

  protected readonly stroke = computed(() => this.thickness() ?? Math.max(3, Math.round(this.size() * 0.08 * 100) / 100));
  protected readonly fraction = computed(() => (this.max() > 0 ? clamp(this.value() / this.max(), 0, 1) : 0));

  private readonly amp = computed(() => (this.wavy() ? (this.amplitude() ?? Math.max(1.2, this.stroke() * 0.3)) : 0));
  private readonly waveLength = computed(() => this.wavelength() ?? Math.max(16, this.stroke() * 3.4));
  private readonly radius = computed(() => this.size() / 2 - this.stroke() / 2 - this.amp());

  protected readonly indicatorPath = computed(() => {
    const f = this.fraction();
    if (f <= 0) return '';
    const c = this.size() / 2;
    const start = this.startAngle();
    const end = start + f * 360;
    return this.wavy()
      ? wavyArcPath(c, c, this.radius(), start, end, this.amp(), this.waveLength())
      : arcPath(c, c, this.radius(), start, end);
  });

  protected readonly trackPath = computed(() => {
    const f = this.fraction();
    if (this.hideTrack() || f >= 1) return '';
    const c = this.size() / 2;
    const r = this.radius();
    const start = this.startAngle();
    if (f <= 0) return arcPath(c, c, r, start, start + 360);
    // Round caps poke out by half the thickness on each side of a gap.
    const gapPx = this.gap() + (this.rounded() ? this.stroke() : 0);
    const gapDeg = this.gap() > 0 || this.rounded() ? pxToDeg(gapPx, r) : 0;
    return arcPath(c, c, r, start + f * 360 + gapDeg, start + 360 - gapDeg);
  });

  protected readonly text = computed(() => this.valueText() ?? formatPercent(this.fraction() * 100));
}
