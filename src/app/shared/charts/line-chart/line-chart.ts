import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { formatNumber } from '../core/chart-format';
import { Point, chartUid, linePath, linearScale, r2, smoothPath } from '../core/geometry';
import { injectChartEntrance } from '../core/entrance';
import { injectHostWidth } from '../core/host-width';

/** One line of a line chart. `null` values leave a hole (e.g. a projection starting mid-way). */
export interface LineSeries {
  values: readonly (number | null)[];
  /** CSS colour. Default `var(--mu-primary)`. */
  color?: string;
  /** Stroke width in px. Default 3 (mockups: 3 main line, 2 secondary/dashed). */
  width?: number;
  /** Dashed stroke: `true` = `4 4`, or any `stroke-dasharray` string. */
  dashed?: boolean | string;
  /** Fill the area under the line with a fading gradient of the line colour. */
  area?: boolean;
  /** Dot (with a surface-coloured ring) on the last point. */
  endDot?: boolean;
  /** Stroke opacity, e.g. 0.55 for a muted comparison line. */
  opacity?: number;
  /** Name, used in the automatic aria-label (and by `mu-legend`). */
  label?: string;
}

/** Horizontal reference line across the plot (average price, target, zero…). */
export interface ReferenceLine {
  value: number;
  color?: string;
  /** Default `true` (`6 4` dashes). */
  dashed?: boolean;
  width?: number;
}

interface DrawnSeries {
  line: string;
  area: string;
  color: string;
  width: number;
  dash: string | null;
  opacity: number;
  gradientId: string;
  dot: Point | null;
}

const PAD_X = 2;
const PAD_Y = 6;

/**
 * Responsive line / area chart (hand-written SVG). Multiple series, gradient area,
 * end-dot marker, dashed lines, reference lines, faint grid and an optional x-axis row.
 * Width follows the container; set the plot `height`.
 *
 * @example
 * <!-- 2.3 "Valore vs Versato" -->
 * <mu-line-chart
 *   [height]="110"
 *   [series]="[
 *     { values: valore, color: 'var(--mu-primary)', area: true, endDot: true, label: 'Valore' },
 *     { values: versato, color: 'var(--mu-on-primary-container)', width: 2, dashed: true, opacity: 0.53, label: 'Versato' },
 *   ]"
 *   [labels]="['gen', 'apr', 'lug', 'ott', 'dic']"
 *   labelColor="rgb(33 0 93 / 67%)"
 * />
 *
 * <!-- 2.6 BTC price with average-price reference -->
 * <mu-line-chart [height]="170" [series]="[{ values: btc, area: true, endDot: true }]"
 *   [references]="[{ value: 9120, color: 'var(--mu-tertiary)' }]" />
 */
@Component({
  selector: 'mu-line-chart',
  templateUrl: './line-chart.html',
  styleUrl: './line-chart.scss',
  host: {
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LineChart {
  protected readonly enter = injectChartEntrance();

  /** Series to draw, back to front. */
  readonly series = input.required<readonly LineSeries[]>();
  /** Plot height in px (the x-axis row, if any, is added below). */
  readonly height = input(110);
  /** Smooth curves (monotone, never overshoots). The mockups use straight segments. */
  readonly smooth = input(false, { transform: booleanAttribute });
  /** X-axis labels, spread edge to edge under the plot (`gen … dic`, `oggi … 20 a`). */
  readonly labels = input<readonly string[]>([]);
  /** X-axis label colour. */
  readonly labelColor = input('var(--mu-on-surface-variant)');
  /** Horizontal reference lines (average price, goal target…). */
  readonly references = input<readonly ReferenceLine[]>([]);
  /** Number of faint horizontal grid lines (0 = none). */
  readonly grid = input(0);
  /** Grid line colour. */
  readonly gridColor = input('var(--mu-outline-variant)');
  /** Force the bottom of the value axis (default: data minimum). */
  readonly min = input<number | undefined>(undefined);
  /** Force the top of the value axis (default: data maximum). */
  readonly max = input<number | undefined>(undefined);
  /** Ring colour around end dots — set it to the card colour if it is not `--mu-surface`. */
  readonly dotRing = input('var(--mu-surface)');
  /** Accessible description. Default: first/last value of each series. */
  readonly ariaLabel = input<string | undefined>(undefined);

  private readonly width = injectHostWidth();
  private readonly uid = chartUid('line');
  protected readonly w = computed(() => this.width());

  private readonly domain = computed(() => {
    const values: number[] = [];
    for (const s of this.series()) for (const v of s.values) if (v !== null && Number.isFinite(v)) values.push(v);
    for (const r of this.references()) values.push(r.value);
    const lo = this.min() ?? (values.length ? Math.min(...values) : 0);
    const hi = this.max() ?? (values.length ? Math.max(...values) : 1);
    const count = Math.max(2, ...this.series().map((s) => s.values.length));
    return { lo, hi, count };
  });

  private readonly scales = computed(() => {
    const { lo, hi, count } = this.domain();
    return {
      x: linearScale(0, count - 1, PAD_X, this.w() - PAD_X),
      y: linearScale(lo, hi, this.height() - PAD_Y, PAD_Y),
    };
  });

  protected readonly drawn = computed<DrawnSeries[]>(() => {
    if (this.w() <= 0) return [];
    const { x, y } = this.scales();
    const bottom = this.height();
    return this.series().map((s, i) => {
      // Split into runs of consecutive non-null values.
      const runs: Point[][] = [];
      let run: Point[] = [];
      s.values.forEach((v, idx) => {
        if (v === null || !Number.isFinite(v)) {
          if (run.length) runs.push(run);
          run = [];
        } else run.push([x(idx), y(v)]);
      });
      if (run.length) runs.push(run);

      const toPath = (pts: Point[]) => (this.smooth() ? smoothPath(pts) : linePath(pts));
      const line = runs.map(toPath).join('');
      const area = s.area
        ? runs
            .filter((pts) => pts.length > 1)
            .map((pts) => `${toPath(pts)}L${r2(pts[pts.length - 1][0])} ${bottom}L${r2(pts[0][0])} ${bottom}Z`)
            .join('')
        : '';
      const lastRun = runs[runs.length - 1];
      const width = s.width ?? 3;
      return {
        line,
        area,
        color: s.color ?? 'var(--mu-primary)',
        width,
        dash: s.dashed ? (typeof s.dashed === 'string' ? s.dashed : '4 4') : null,
        opacity: s.opacity ?? 1,
        gradientId: `${this.uid}-g${i}`,
        dot: s.endDot && lastRun ? lastRun[lastRun.length - 1] : null,
      };
    });
  });

  protected readonly refLines = computed(() => {
    if (this.w() <= 0) return [];
    const { y } = this.scales();
    return this.references().map((r) => ({
      y: r2(y(r.value)),
      color: r.color ?? 'var(--mu-outline)',
      width: r.width ?? 2,
      dash: r.dashed === false ? null : '6 4',
    }));
  });

  protected readonly gridLines = computed(() => {
    const n = this.grid();
    if (n <= 0) return [];
    const h = this.height() - 2 * PAD_Y;
    return Array.from({ length: n }, (_, i) => r2(PAD_Y + (h * i) / Math.max(1, n - 1)));
  });

  protected readonly label = computed(() => {
    const explicit = this.ariaLabel();
    if (explicit) return explicit;
    const parts = this.series().map((s) => {
      const vals = s.values.filter((v): v is number => v !== null);
      if (!vals.length) return '';
      return `${s.label ?? 'serie'} da ${formatNumber(vals[0])} a ${formatNumber(vals[vals.length - 1])}`;
    });
    return `Grafico a linee: ${parts.filter(Boolean).join('; ')}`;
  });
}
