import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { ChartTooltip } from '../core/chart-tooltip';
import { formatNumber } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';
import { injectHostWidth } from '../core/host-width';
import { ChartScrub, TooltipView, tooltipAlign, tooltipText } from '../core/scrub';

/** A stacked piece of a column (bottom → top order). */
export interface BarSegment {
  value: number;
  color: string;
  label?: string;
}

/** One column of a bar chart. Give either `value` or `segments` (stacked column). */
export interface BarDatum {
  value?: number;
  /** Stacked column pieces, bottom first. Overrides `value`. */
  segments?: readonly BarSegment[];
  /** Category label under the bar (e.g. month initial). */
  label?: string;
  /** Bar colour. Default: the chart `color`. Use e.g. `var(--mu-tertiary)` to flag a bar. */
  color?: string;
  /** Text above the bar (only drawn when set). */
  valueLabel?: string;
  /** Tooltip title (e.g. "marzo 2026"). Giving it to any bar makes the chart explorable (hover, touch, ←/→). */
  tooltip?: string;
}

interface DrawnPiece {
  height: number;
  color: string;
  radius: string;
}

interface DrawnColumn {
  bottom: number;
  height: number;
  negative: boolean;
  pieces: DrawnPiece[];
  label: string;
  valueLabel: string;
}

/**
 * Vertical bar chart (HTML/CSS, responsive). Rounded bars, labels under the bars,
 * per-bar colour (highlight), optional dashed target line, negative values (bars hang
 * below a zero line) and stacked columns.
 *
 * @example
 * <!-- 2.3 "Versamenti mensili": months under plan are tertiary -->
 * <mu-bar-chart [height]="90" [target]="1000" [bars]="[
 *   { value: 1000, label: 'G' }, { value: 700, label: 'M', color: 'var(--mu-tertiary)' }, …
 * ]" />
 *
 * <!-- 8.6 "Percorso di rischio": stacked columns, equity bottom / bonds top -->
 * <mu-bar-chart [height]="90" [gap]="4" [radius]="6" [bars]="[
 *   { segments: [{ value: 85, color: 'var(--mu-success)' }, { value: 15, color: 'var(--mu-tertiary)' }] }, …
 * ]" />
 */
@Component({
  selector: 'mu-bar-chart',
  imports: [ChartTooltip],
  templateUrl: './bar-chart.html',
  styleUrl: './bar-chart.scss',
  host: {
    '[attr.role]': 'interactive() ? "group" : "img"',
    '[attr.aria-roledescription]': 'interactive() ? "grafico" : null',
    '[attr.tabindex]': 'interactive() ? 0 : null',
    '[attr.aria-label]': 'label()',
    '[class.mu-enter]': 'enter()',
    '[class.mu-bars--interactive]': 'interactive()',
    '(keydown)': 'interactive() && scrub.onKeydown($event)',
    '(blur)': 'scrub.hide()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarChart {
  protected readonly enter = injectChartEntrance();
  private readonly width = injectHostWidth();

  /** Columns, left to right. */
  readonly bars = input.required<readonly BarDatum[]>();
  /** Plot height in px (labels are added below). */
  readonly height = input(90);
  /** Gap between columns in px. */
  readonly gap = input(5);
  /** Outer corner radius in px. */
  readonly radius = input(8);
  /** Default bar colour. */
  readonly color = input('var(--mu-primary)');
  /** Gap between stacked pieces in px. */
  readonly stackGap = input(2);
  /** Corner radius where stacked pieces meet. */
  readonly innerRadius = input(2);
  /** Optional target value, drawn as a dashed horizontal line. */
  readonly target = input<number | undefined>(undefined);
  /** Target line colour. */
  readonly targetColor = input('var(--mu-on-surface-variant)');
  /** Force the top of the scale (default: largest value / target). */
  readonly max = input<number | undefined>(undefined);
  /** Minimum visible bar height in px for non-zero values. */
  readonly minBarHeight = input(4);
  /** Label colour under the bars. */
  readonly labelColor = input('var(--mu-on-surface-variant)');
  /** Accessible description. Default: `label value` list. */
  readonly ariaLabel = input<string | undefined>(undefined);
  /** Formats values in the tooltip and the automatic aria-label (e.g. `formatEuro`). */
  readonly valueFormat = input<(v: number) => string>(formatNumber);
  /** Data still loading: draws placeholder bars. */
  readonly loading = input(false, { transform: booleanAttribute });
  /** Shown when there are no bars. */
  readonly emptyText = input('Nessun dato da mostrare');

  protected readonly empty = computed(() => this.bars().length === 0);
  protected readonly interactive = computed(() => !this.loading() && this.bars().some((b) => b.tooltip));

  // ---------- tooltip ----------

  private readonly count = computed(() => this.bars().length);
  protected readonly scrub = new ChartScrub(this.count, (px) => {
    const w = this.width();
    return w > 0 ? Math.floor((px / w) * this.count()) : 0;
  });

  protected readonly tip = computed<TooltipView | null>(() => {
    const i = this.scrub.active();
    const b = i === null ? undefined : this.bars()[i];
    const w = this.width();
    if (!b || i === null || !this.interactive() || w <= 0) return null;
    const fmt = this.valueFormat();
    const rows = b.segments?.length
      ? b.segments.map((s) => ({ color: s.color, label: s.label ?? '', value: fmt(s.value) }))
      : [{ color: b.color ?? this.color(), label: '', value: fmt(b.value ?? 0) }];
    const x = ((i + 0.5) * w) / this.count();
    return { x, title: b.tooltip ?? b.label ?? '', rows, align: tooltipAlign(x, w) };
  });

  protected readonly liveText = computed(() => {
    const t = this.tip();
    return t && this.scrub.keyboard() ? tooltipText(t) : '';
  });

  private readonly totals = computed(() =>
    this.bars().map((b) => (b.segments ? b.segments.reduce((s, p) => s + Math.max(0, p.value), 0) : (b.value ?? 0))),
  );

  private readonly scale = computed(() => {
    const totals = this.totals();
    const target = this.target();
    const hi = this.max() ?? Math.max(0, ...totals, target ?? 0);
    const lo = Math.min(0, ...totals);
    const span = hi - lo || 1;
    const k = this.height() / span;
    return { k, zero: -lo * k };
  });

  protected readonly hasNegative = computed(() => this.totals().some((t) => t < 0));
  protected readonly zeroY = computed(() => this.scale().zero);

  protected readonly columns = computed<DrawnColumn[]>(() => {
    const { k, zero } = this.scale();
    const outer = this.radius();
    const inner = this.innerRadius();
    const minH = this.minBarHeight();
    const totals = this.totals();
    return this.bars().map((b, i) => {
      const total = totals[i];
      const negative = total < 0;
      let height = Math.abs(total) * k;
      if (total !== 0) height = Math.max(minH, height);
      const base = { label: b.label ?? '', valueLabel: b.valueLabel ?? '', negative };
      if (b.segments?.length) {
        const pieces = b.segments.filter((p) => p.value > 0);
        const gaps = this.stackGap() * Math.max(0, pieces.length - 1);
        const usable = Math.max(0, height - gaps);
        const sum = total || 1;
        const n = pieces.length;
        // Rendered top → bottom (column-reverse is avoided for simpler radii).
        const drawn = pieces
          .map((p, idx) => {
            const top = idx === n - 1 ? outer : inner;
            const bottom = idx === 0 ? outer : inner;
            return { height: (p.value / sum) * usable, color: p.color, radius: `${top}px ${top}px ${bottom}px ${bottom}px` };
          })
          .reverse();
        return { ...base, bottom: zero, height, pieces: drawn };
      }
      return {
        ...base,
        bottom: negative ? zero - height : zero,
        height,
        pieces: [{ height, color: b.color ?? this.color(), radius: `${outer}px` }],
      };
    });
  });

  protected readonly targetBottom = computed(() => {
    const t = this.target();
    if (t === undefined) return null;
    const { k, zero } = this.scale();
    return zero + t * k;
  });

  protected readonly hasLabels = computed(() => this.bars().some((b) => b.label));

  protected readonly label = computed(() => {
    const hint = this.interactive() ? '. Usa le frecce sinistra e destra per leggere le singole barre' : '';
    const explicit = this.ariaLabel();
    if (explicit) return explicit + hint;
    if (this.loading()) return 'Grafico in caricamento';
    if (this.empty()) return this.emptyText();
    const totals = this.totals();
    const fmt = this.valueFormat();
    return `Grafico a barre: ${this.bars()
      .map((b, i) => `${b.tooltip ?? b.label ?? i + 1} ${b.valueLabel ?? fmt(totals[i])}`)
      .join(', ')}${hint}`;
  });
}
