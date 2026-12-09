import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { ChartTooltip } from '../core/chart-tooltip';
import { formatNumber } from '../core/chart-format';
import { Point, chartUid, clamp, linePath, linearScale, r2, smoothPath } from '../core/geometry';
import { injectChartEntrance } from '../core/entrance';
import { injectHostWidth } from '../core/host-width';
import { ChartScrub, TooltipView, niceTicks, tooltipAlign, tooltipText } from '../core/scrub';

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
  /** Name, used in the tooltip, the automatic aria-label (and by `mu-legend`). */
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

/** A label on the x axis under point `index` (dates that aren't evenly spread stay under their point). */
export interface AxisTick {
  index: number;
  label: string;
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

const finite = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);

/**
 * Responsive line / area chart (hand-written SVG). Multiple series, gradient area, end-dot marker, dashed lines,
 * reference lines, faint grid, value axis (`yTicks`) and x-axis labels. Width follows the container; set the plot
 * `height`.
 *
 * Give `tooltipTitles` (one per point, e.g. the dates) to make it explorable: hover, a finger dragging sideways or
 * ←/→ when focused show a tooltip with every series' value at that point (formatted with `valueFormat`, so euro
 * amounts follow "Nascondi importi").
 *
 * @example
 * <!-- 2.3 "Valore vs Versato", explorable, with a euro axis -->
 * <mu-line-chart
 *   [height]="140"
 *   [series]="[
 *     { values: valore, area: true, endDot: true, label: 'Valore' },
 *     { values: versato, color: 'var(--mu-on-primary-container)', width: 2, dashed: true, opacity: 0.53, label: 'Versato' },
 *   ]"
 *   [tooltipTitles]="days"  [valueFormat]="euro"  [yTicks]="3"  [axisFormat]="euroCompact"  [xTicks]="ticks"
 * />
 *
 * <!-- 2.6 BTC price with average-price reference -->
 * <mu-line-chart [height]="170" [series]="[{ values: btc, area: true, endDot: true }]"
 *   [references]="[{ value: 9120, color: 'var(--mu-tertiary)' }]" />
 */
@Component({
  selector: 'mu-line-chart',
  imports: [ChartTooltip],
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
  /** X-axis labels placed under given points (wins over `labels`). */
  readonly xTicks = input<readonly AxisTick[]>([]);
  /** Axis label colour. */
  readonly labelColor = input('var(--mu-on-surface-variant)');
  /** Horizontal reference lines (average price, goal target…). */
  readonly references = input<readonly ReferenceLine[]>([]);
  /** Number of faint horizontal grid lines (0 = none). Ignored when `yTicks` is set. */
  readonly grid = input(0);
  /** Grid line colour. */
  readonly gridColor = input('var(--mu-outline-variant)');
  /** About this many round-number value ticks, labelled with `axisFormat` (0 = no value axis). */
  readonly yTicks = input(0);
  /** Force the bottom of the value axis (default: data minimum). */
  readonly min = input<number | undefined>(undefined);
  /** Force the top of the value axis (default: data maximum). */
  readonly max = input<number | undefined>(undefined);
  /** Ring colour around end dots — set it to the card colour if it is not `--mu-surface`. */
  readonly dotRing = input('var(--mu-surface)');
  /** One title per point (dates…): turns on the tooltip and keyboard exploration. */
  readonly tooltipTitles = input<readonly string[]>([]);
  /** Formats values in the tooltip and the automatic aria-label (e.g. `formatEuro`). */
  readonly valueFormat = input<(v: number) => string>(formatNumber);
  /** Formats the value-axis labels (e.g. compact euro). Default `valueFormat`. */
  readonly axisFormat = input<((v: number) => string) | undefined>(undefined);
  /** Data still loading: draws a placeholder instead of the lines. */
  readonly loading = input(false, { transform: booleanAttribute });
  /** Shown when no series has a value. */
  readonly emptyText = input('Nessun dato per questo periodo');
  /** Accessible description. Default: range, minimum and maximum of each series. */
  readonly ariaLabel = input<string | undefined>(undefined);

  private readonly width = injectHostWidth();
  private readonly uid = chartUid('line');
  protected readonly w = computed(() => this.width());

  protected readonly count = computed(() => Math.max(0, ...this.series().map((s) => s.values.length)));
  protected readonly empty = computed(() => !this.series().some((s) => s.values.some(finite)));
  protected readonly interactive = computed(() => this.tooltipTitles().length > 0 && !this.empty() && !this.loading());

  private readonly dataRange = computed(() => {
    const values: number[] = [];
    for (const s of this.series()) for (const v of s.values) if (finite(v)) values.push(v);
    for (const r of this.references()) values.push(r.value);
    return { lo: this.min() ?? (values.length ? Math.min(...values) : 0), hi: this.max() ?? (values.length ? Math.max(...values) : 1) };
  });

  /** Round-number ticks; the value axis is stretched to them (unless `min`/`max` pin it). */
  protected readonly ticks = computed(() => {
    const n = this.yTicks();
    if (n < 2 || this.empty()) return [];
    const { lo, hi } = this.dataRange();
    const ticks = niceTicks(lo, hi, n);
    return ticks.filter((t) => (this.min() === undefined || t >= this.min()!) && (this.max() === undefined || t <= this.max()!));
  });

  private readonly domain = computed(() => {
    let { lo, hi } = this.dataRange();
    const t = this.ticks();
    if (t.length) {
      if (this.min() === undefined) lo = Math.min(lo, t[0]);
      if (this.max() === undefined) hi = Math.max(hi, t[t.length - 1]);
    }
    return { lo, hi, count: Math.max(2, this.count()) };
  });

  private readonly scales = computed(() => {
    const { lo, hi, count } = this.domain();
    return {
      x: linearScale(0, count - 1, PAD_X, this.w() - PAD_X),
      y: linearScale(lo, hi, this.height() - PAD_Y, PAD_Y),
    };
  });

  protected readonly drawn = computed<DrawnSeries[]>(() => {
    if (this.w() <= 0 || this.loading()) return [];
    const { x, y } = this.scales();
    const bottom = this.height();
    return this.series().map((s, i) => {
      // Split into runs of consecutive non-null values.
      const runs: Point[][] = [];
      let run: Point[] = [];
      s.values.forEach((v, idx) => {
        if (!finite(v)) {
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
    if (this.w() <= 0 || this.loading()) return [];
    const { y } = this.scales();
    return this.references().map((r) => ({
      y: r2(y(r.value)),
      color: r.color ?? 'var(--mu-outline)',
      width: r.width ?? 2,
      dash: r.dashed === false ? null : '6 4',
    }));
  });

  protected readonly gridLines = computed(() => {
    if (this.yTicks() > 0) {
      if (this.w() <= 0) return [];
      const { y } = this.scales();
      return this.ticks().map((t) => r2(y(t)));
    }
    const n = this.grid();
    if (n <= 0) return [];
    const h = this.height() - 2 * PAD_Y;
    return Array.from({ length: n }, (_, i) => r2(PAD_Y + (h * i) / Math.max(1, n - 1)));
  });

  /** Value-axis labels, drawn just above their grid line at the left edge. */
  protected readonly axisLabels = computed(() => {
    if (this.w() <= 0 || !this.ticks().length) return [];
    const { y } = this.scales();
    const fmt = this.axisFormat() ?? this.valueFormat();
    return this.ticks().map((t) => ({ y: r2(y(t)), text: fmt(t) }));
  });

  /** X labels under their points; the outer ones are aligned to the edges so they never overflow. */
  protected readonly xLabels = computed(() => {
    const ticks = this.xTicks();
    if (!ticks.length || this.w() <= 0) return [];
    const { x } = this.scales();
    const last = this.count() - 1;
    return ticks.map((t) => ({
      left: r2(x(t.index)),
      label: t.label,
      align: t.index <= 0 ? 'start' : t.index >= last ? 'end' : 'center',
    }));
  });

  // ---------- tooltip ----------

  protected readonly scrub = new ChartScrub(this.count, (px) => {
    const span = this.w() - 2 * PAD_X;
    return span > 0 ? ((px - PAD_X) / span) * (this.count() - 1) : 0;
  });

  /** Guide line, dots and bubble for the point under the pointer / keyboard. */
  protected readonly tip = computed(() => {
    const i = this.scrub.active();
    if (i === null || !this.interactive() || this.w() <= 0) return null;
    const { x, y } = this.scales();
    const px = clamp(x(i), 0, this.w());
    const fmt = this.valueFormat();
    const dots: { x: number; y: number; color: string }[] = [];
    const rows: TooltipView['rows'] = [];
    for (const s of this.series()) {
      const v = s.values[i];
      if (!finite(v)) continue;
      const color = s.color ?? 'var(--mu-primary)';
      dots.push({ x: r2(px), y: r2(y(v)), color });
      rows.push({ color, label: s.label ?? '', value: fmt(v), dashed: !!s.dashed });
    }
    if (!rows.length) return null;
    const view: TooltipView = { x: r2(px), title: this.tooltipTitles()[i] ?? '', rows, align: tooltipAlign(px, this.w()) };
    return { x: r2(px), dots, view };
  });

  /** Read out only for keyboard moves, so pointer scrubbing doesn't flood a screen reader. */
  protected readonly liveText = computed(() => {
    const t = this.tip();
    return t && this.scrub.keyboard() ? tooltipText(t.view) : '';
  });

  protected readonly label = computed(() => {
    const explicit = this.ariaLabel();
    if (explicit) return explicit;
    if (this.loading()) return 'Grafico in caricamento';
    if (this.empty()) return this.emptyText();
    const fmt = this.valueFormat();
    const titles = this.tooltipTitles();
    const at = (idx: number) => (titles[idx] ? ` (${titles[idx]})` : '');
    const parts = this.series().map((s) => {
      const idx = s.values.map((v, i) => (finite(v) ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) return '';
      const vals = idx.map((i) => s.values[i] as number);
      const first = idx[0];
      const last = idx[idx.length - 1];
      let text = `${s.label ?? 'serie'} da ${fmt(vals[0])}${at(first)} a ${fmt(vals[vals.length - 1])}${at(last)}`;
      if (vals.length > 2) text += `, minimo ${fmt(Math.min(...vals))}, massimo ${fmt(Math.max(...vals))}`;
      return text;
    });
    const hint = this.interactive() ? '. Usa le frecce sinistra e destra per leggere i singoli valori' : '';
    return `Grafico a linee: ${parts.filter(Boolean).join('; ')}${hint}`;
  });
}
