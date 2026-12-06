import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { formatNumber } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';
import { arcPath, clamp } from '../core/geometry';

/** Highlighted range on the gauge track (e.g. the profile you picked: 4–6). */
export interface GaugeBand {
  from: number;
  to: number;
  color?: string;
}

/**
 * Semi-circular gauge (2.4 Rischio "5,2 su 10"): thick arc with track, optional highlighted
 * band and projected centre content (sits on the arc baseline). Scales down with its container.
 *
 * @example
 * <mu-gauge [value]="5.2" [max]="10" [band]="{ from: 4, to: 6 }" ariaLabel="Rischio">
 *   <span class="mu-display-l">5,2</span>
 *   <span class="mu-body-s">su 10</span>
 * </mu-gauge>
 */
@Component({
  selector: 'mu-gauge',
  templateUrl: './gauge.html',
  styleUrl: './gauge.scss',
  host: {
    '[class.mu-enter]': 'enter()',
    '[style.width.px]': 'size()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Gauge {
  protected readonly enter = injectChartEntrance();

  /** Current value. */
  readonly value = input.required<number>();
  /** Scale start. */
  readonly min = input(0);
  /** Scale end. */
  readonly max = input(10);
  /** Diameter in px (the gauge is half as tall, plus 10px for the centre text). */
  readonly size = input(240);
  /** Arc thickness in px. Default: 11% of `size`. */
  readonly thickness = input<number | undefined>(undefined);
  /** Active arc colour. */
  readonly color = input('var(--mu-primary)');
  /** Track colour (mockup: white 60% on a primary-container card). */
  readonly trackColor = input('rgb(255 255 255 / 60%)');
  /** Highlighted range drawn on the track, under the active arc. */
  readonly band = input<GaugeBand | undefined>(undefined);
  /** Rounded arc ends (M3 Expressive). The mockup uses flat ends. */
  readonly rounded = input(false, { transform: booleanAttribute });
  /** Accessible name, e.g. "Rischio del portafoglio". */
  readonly ariaLabel = input<string | undefined>(undefined);
  /** Accessible value text. Default: "5,2 su 10". */
  readonly valueText = input<string | undefined>(undefined);

  protected readonly stroke = computed(() => this.thickness() ?? Math.round(this.size() * 0.11 * 10) / 10);
  protected readonly viewBox = computed(() => `0 0 ${this.size()} ${this.size() / 2}`);

  private angleOf(v: number): number {
    const span = this.max() - this.min() || 1;
    return -90 + clamp((v - this.min()) / span, 0, 1) * 180;
  }

  private arc(from: number, to: number): string {
    const c = this.size() / 2;
    return arcPath(c, c, c - this.stroke() / 2, from, to);
  }

  protected readonly trackPath = computed(() => this.arc(-90, 90));
  protected readonly activePath = computed(() => this.arc(-90, this.angleOf(this.value())));
  protected readonly bandArc = computed(() => {
    const b = this.band();
    if (!b) return null;
    return { d: this.arc(this.angleOf(b.from), this.angleOf(b.to)), color: b.color ?? 'var(--mu-primary-fixed-dim)' };
  });

  protected readonly text = computed(
    () => this.valueText() ?? `${formatNumber(this.value())} su ${formatNumber(this.max())}`,
  );
}
