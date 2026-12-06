import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ChartSegment } from '../core/chart-types';
import { formatPercent, share } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';
import { annulusPath, ringSegmentPath } from '../core/geometry';

interface DonutArc {
  d: string;
  color: string;
  /** Stroke width used to round the corners (0 = sharp). */
  stroke: number;
}

/**
 * Donut chart: part-to-whole ring with M3-style gaps between slices and optional
 * rounded slice corners. Anything projected inside is centred in the hole.
 *
 * @example
 * <mu-donut-chart
 *   [size]="124"
 *   [segments]="[
 *     { value: 37.1, color: 'var(--mu-cat-cash)', label: 'Liquidità' },
 *     { value: 41.2, color: 'var(--mu-cat-etf)', label: 'ETF core' },
 *     { value: 12.4, color: 'var(--mu-cat-thematic)', label: 'Tematici' },
 *     { value: 5.9, color: 'var(--mu-cat-crypto)', label: 'Crypto' },
 *     { value: 1.4, color: 'var(--mu-cat-trading)', label: 'Trading' },
 *   ]">
 *   <span class="mu-headline-s">5</span>
 *   <span class="mu-body-s mu-text-variant">categorie</span>
 * </mu-donut-chart>
 */
@Component({
  selector: 'mu-donut-chart',
  templateUrl: './donut-chart.html',
  styleUrl: './donut-chart.scss',
  host: {
    '[class.mu-enter]': 'enter()',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DonutChart {
  protected readonly enter = injectChartEntrance();

  /** Slices, drawn clockwise from `startAngle`. Values are relative (need not sum to 100). */
  readonly segments = input.required<readonly ChartSegment[]>();
  /** Outer diameter in px. */
  readonly size = input(124);
  /** Ring thickness in px. Default: 15% of `size` (mockups use 15–19%). */
  readonly thickness = input<number | undefined>(undefined);
  /** Gap between slices in px, constant from inner to outer edge. `0` = touching slices. */
  readonly gap = input(3);
  /** Corner radius of each slice in px (`0` = sharp cut as in the mockups, `3`–`6` = rounded). */
  readonly cornerRadius = input(0);
  /** Rotation of the first slice in degrees, clockwise from 12 o'clock. */
  readonly startAngle = input(0);
  /**
   * Optional full-scale value. When the slices sum to less than `max`, the remainder is
   * left empty and drawn with `trackColor` (e.g. a budget that is only partly allocated).
   */
  readonly max = input<number | undefined>(undefined);
  /** Colour of the empty remainder when `max` is set. */
  readonly trackColor = input('var(--mu-surface-container-highest)');
  /** Accessible description. Default: `label percent` list built from the slices. */
  readonly ariaLabel = input<string | undefined>(undefined);

  private readonly total = computed(() => this.segments().reduce((sum, s) => sum + Math.max(0, s.value), 0));

  protected readonly arcs = computed<DonutArc[]>(() => {
    const outer = this.size() / 2;
    const inner = outer - Math.min(this.thickness() ?? Math.round(this.size() * 0.15), outer);
    const total = this.total();
    const full = Math.max(total, this.max() ?? 0);
    if (full <= 0) return [];

    const slices = this.segments()
      .filter((s) => s.value > 0)
      .map((s) => ({ value: s.value, color: s.color }));
    if (full > total) slices.push({ value: full - total, color: this.trackColor() });

    if (slices.length === 1) {
      return [{ d: annulusPath(outer, outer, outer, inner), color: slices[0].color, stroke: 0 }];
    }

    const maxRadius = Math.max(0, Math.min(this.cornerRadius(), (outer - inner) / 2 - 0.01));
    let angle = this.startAngle();
    const arcs: DonutArc[] = [];
    for (const slice of slices) {
      const start = angle;
      const end = angle + (slice.value / full) * 360;
      angle = end;
      // Rounded corners: shrink the slice by `rr` on every side, then stroke it 2·rr wide with
      // round joins. Thin slices fall back to smaller radii, then to a sharp cut.
      for (const rr of maxRadius > 0 ? [maxRadius, maxRadius / 2, 0] : [0]) {
        const d = ringSegmentPath(outer, outer, outer - rr, inner + rr, start, end, this.gap() + 2 * rr);
        if (d) {
          arcs.push({ d, color: slice.color, stroke: rr * 2 });
          break;
        }
      }
    }
    return arcs;
  });

  protected readonly label = computed(() => {
    const explicit = this.ariaLabel();
    if (explicit) return explicit;
    const total = this.total();
    const parts = this.segments().map((s) => `${s.label ?? ''} ${formatPercent(share(s.value, total))}`.trim());
    return `Grafico ad anello: ${parts.join(', ')}`;
  });
}
