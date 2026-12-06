import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatNumber } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';

/** One step of a waterfall. */
export interface WaterfallStep {
  label: string;
  /** Delta for normal steps; absolute level for `total` steps (omit to use the running total). */
  value?: number;
  /** Absolute bar from the baseline (first "Inizio" and last "Fine" bars). */
  total?: boolean;
  /** Bar colour override. Defaults: totals `--mu-secondary`, gains `--mu-success`, losses `--mu-error`. */
  color?: string;
  /** Text above the bar, e.g. `+350`, `11,2k`. Default: formatted delta / level. */
  valueLabel?: string;
  /** Colour of the value text. Default: on-surface, error for negative deltas. */
  valueColor?: string;
}

interface DrawnStep {
  bottom: number;
  height: number;
  color: string;
  valueLabel: string;
  valueColor: string;
  label: string;
}

const VALUE_ROOM = 20;

/**
 * Waterfall chart (7.6 "Da dove arriva la crescita"): start total, floating gain/loss bars,
 * end total. The value axis starts at `baseline` (auto: a bit under the lowest level) so
 * small deltas on a large total stay readable — like the mockup.
 *
 * @example
 * <mu-waterfall-chart [height]="150" [steps]="[
 *   { label: 'Inizio', value: 11200, total: true, valueLabel: '11,2k' },
 *   { label: 'Versato', value: 1000, color: 'var(--mu-primary)', valueLabel: '+1000' },
 *   { label: 'ETF', value: 350, valueLabel: '+350' },
 *   { label: 'Crypto', value: -42, valueLabel: '−42' },
 *   { label: 'Liquid.', value: 4, valueLabel: '+4' },
 *   { label: 'Fine', total: true, valueLabel: '12,5k' },
 * ]" />
 */
@Component({
  selector: 'mu-waterfall-chart',
  templateUrl: './waterfall-chart.html',
  styleUrl: './waterfall-chart.scss',
  host: {
    role: 'img',
    '[attr.aria-label]': 'label()',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaterfallChart {
  protected readonly enter = injectChartEntrance();

  /** Steps, left to right. */
  readonly steps = input.required<readonly WaterfallStep[]>();
  /** Plot height in px, including the room for value labels above bars. */
  readonly height = input(150);
  /** Gap between bars in px. */
  readonly gap = input(6);
  /** Bar corner radius in px. */
  readonly radius = input(8);
  /** Minimum bar height in px (tiny deltas stay visible). */
  readonly minBarHeight = input(4);
  /** Value where the bars start. Default: lowest level − 45% of the level range. */
  readonly baseline = input<number | undefined>(undefined);
  /** Accessible description. Default: `label value` list. */
  readonly ariaLabel = input<string | undefined>(undefined);

  /** [from, to] level of every step. */
  private readonly levels = computed(() => {
    let running = 0;
    return this.steps().map((s) => {
      if (s.total) {
        running = s.value ?? running;
        return { from: null as number | null, to: running, delta: running };
      }
      const from = running;
      running += s.value ?? 0;
      return { from, to: running, delta: s.value ?? 0 };
    });
  });

  protected readonly drawn = computed<DrawnStep[]>(() => {
    const levels = this.levels();
    const all = levels.flatMap((l) => (l.from === null ? [l.to] : [l.from, l.to]));
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    const base = this.baseline() ?? Math.max(lo > 0 ? 0 : lo, lo - (hi - lo || Math.abs(hi) || 1) * 0.45);
    const k = (this.height() - VALUE_ROOM) / (hi - base || 1);
    const minH = this.minBarHeight();
    return this.steps().map((s, i) => {
      const l = levels[i];
      const a = l.from ?? base;
      const bottomV = Math.min(a, l.to);
      const topV = Math.max(a, l.to);
      const height = Math.max(minH, (topV - bottomV) * k);
      const negative = !s.total && l.delta < 0;
      const color =
        s.color ?? (s.total ? 'var(--mu-secondary)' : negative ? 'var(--mu-error)' : 'var(--mu-success)');
      return {
        bottom: negative ? (l.from! - base) * k - height : (bottomV - base) * k,
        height,
        color,
        label: s.label,
        valueLabel: s.valueLabel ?? (s.total ? formatNumber(l.to) : `${l.delta >= 0 ? '+' : ''}${formatNumber(l.delta)}`),
        valueColor: s.valueColor ?? (negative ? 'var(--mu-error)' : 'var(--mu-on-surface)'),
      };
    });
  });

  protected readonly label = computed(() => {
    const explicit = this.ariaLabel();
    if (explicit) return explicit;
    return `Grafico a cascata: ${this.drawn()
      .map((d) => `${d.label} ${d.valueLabel}`)
      .join(', ')}`;
  });
}
