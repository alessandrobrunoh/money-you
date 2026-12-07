import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { ChartTone, toneColor } from '../core/chart-types';
import { ProgressBar } from '../progress-bar/progress-bar';

/** One labelled bar. */
export interface BarListItem {
  label: string;
  /** Bar length is `|value| / max`. Negative values are allowed (drawn the same way, red by default). */
  value: number;
  /** Text on the right, e.g. `+€ 820`, `60,4%`. */
  valueLabel?: string;
  /** Bar colour. Default: list `color`, or `--mu-error` for negative values. */
  color?: string;
  /** Tone of the value text. Default: `error` for negative values. */
  tone?: ChartTone;
  /** Optional secondary text after the label (e.g. ticker · weight in 7.13). */
  hint?: string;
  /** Dim the whole row (e.g. 0% exposure rows in 7.13). */
  muted?: boolean;
}

/**
 * List of labelled horizontal bars, two layouts:
 * - `inline`: label | bar | value on one line (2.3 "Chi ha fatto il rendimento", 7.3 executions)
 * - `stacked`: label … value on a line, full-width bar below (2.3 "Dal lordo al netto",
 *   2.4 "Esposizione", 7.13 NVIDIA exposure)
 *
 * @example
 * <mu-bar-list [thickness]="10" hideTrack [items]="[
 *   { label: 'ETF core', value: 820, valueLabel: '+€ 820', color: 'var(--mu-cat-etf)' },
 *   { label: 'Trading', value: -37, valueLabel: '−€ 37' },
 * ]" />
 *
 * <mu-bar-list layout="stacked" [thickness]="12" [max]="100" trackColor="var(--mu-tint-track)" [items]="[
 *   { label: 'Azioni', value: 60.4, valueLabel: '60,4%' },
 *   { label: 'Crypto', value: 6.3, valueLabel: '6,3%', color: 'var(--mu-cat-crypto)' },
 * ]" />
 */
@Component({
  selector: 'mu-bar-list',
  imports: [ProgressBar],
  templateUrl: './bar-list.html',
  styleUrl: './bar-list.scss',
  host: {
    role: 'list',
    '[class.mu-bar-list--stacked]': 'layout() === "stacked"',
    '[attr.aria-label]': 'ariaLabel() ?? null',
    '[style.gap.px]': 'rowGap()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarList {
  /** Rows, top to bottom. */
  readonly items = input.required<readonly BarListItem[]>();
  /** `inline` (label | bar | value) or `stacked` (text row above a full-width bar). */
  readonly layout = input<'inline' | 'stacked'>('inline');
  /** Full-scale value. Default: the largest |value|. */
  readonly max = input<number | undefined>(undefined);
  /** Bar thickness in px. */
  readonly thickness = input(8);
  /** Default bar colour. */
  readonly color = input('var(--mu-primary)');
  /** Track colour. */
  readonly trackColor = input('var(--mu-secondary-container)');
  /** Draw only the bar, no track. */
  readonly hideTrack = input(false, { transform: booleanAttribute });
  /** Show the stop dot at the end of the track. */
  readonly stop = input(false, { transform: booleanAttribute });
  /** Inline layout: label column width (CSS length). `auto` sizes to the longest label. */
  readonly labelWidth = input('auto');
  /** Inline layout: bar column width (CSS length). Default: takes the free space. */
  readonly barWidth = input('1fr');
  /** Gap between rows in px. Default 10 inline, 12 stacked. */
  readonly gap = input<number | undefined>(undefined);
  /** Accessible name of the list. */
  readonly ariaLabel = input<string | undefined>(undefined);

  protected readonly rowGap = computed(() => this.gap() ?? (this.layout() === 'stacked' ? 12 : 10));
  protected readonly columns = computed(() => `${this.labelWidth()} ${this.barWidth()} auto`);

  protected readonly rows = computed(() => {
    const items = this.items();
    const max = this.max() ?? Math.max(0, ...items.map((i) => Math.abs(i.value)));
    return items.map((i) => {
      const negative = i.value < 0;
      return {
        ...i,
        pct: max > 0 ? (Math.abs(i.value) / max) * 100 : 0,
        barColor: i.color ?? (negative ? 'var(--mu-error)' : this.color()),
        valueColor: toneColor(i.tone ?? (negative ? 'error' : 'default')),
      };
    });
  });
}
