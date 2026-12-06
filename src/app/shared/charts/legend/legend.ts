import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ChartTone, toneColor } from '../core/chart-types';

/** One legend entry. */
export interface LegendItem {
  color: string;
  label: string;
  /** Optional value shown right-aligned (vertical) or after the label (horizontal). */
  value?: string;
  /** Semantic colour of the value (e.g. `error` for an off-target share). */
  tone?: ChartTone;
  /** Explicit value colour (overrides `tone`). */
  valueColor?: string;
  /** Per-item marker override (e.g. a dashed series in an otherwise dotted legend). */
  marker?: LegendMarker;
}

export type LegendMarker = 'dot' | 'line' | 'dash' | 'square';

/**
 * Chart legend. Vertical list with right-aligned values (2.1 allocation, 5.3, 5.4) or a
 * horizontal wrap of keys (2.3 "— Valore — Versato", 3.3, 7.3, 8.6).
 *
 * @example
 * <mu-legend [items]="[
 *   { color: 'var(--mu-cat-cash)', label: 'Liquidità', value: '37,1%' },
 *   { color: 'var(--mu-cat-etf)', label: 'ETF core', value: '41,2%', tone: 'error' },
 * ]" />
 *
 * <mu-legend orientation="horizontal" marker="line" [items]="[
 *   { color: 'var(--mu-primary)', label: 'Valore' },
 *   { color: 'rgb(33 0 93 / 53%)', label: 'Versato' },
 * ]" />
 */
@Component({
  selector: 'mu-legend',
  templateUrl: './legend.html',
  styleUrl: './legend.scss',
  host: {
    role: 'list',
    '[class.mu-legend--horizontal]': 'orientation() === "horizontal"',
    '[class.mu-legend--s]': 'resolvedSize() === "s"',
    '[style.color]': 'textColor()',
    '[style.gap]': 'rowGap()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Legend {
  /** Entries in display order. */
  readonly items = input.required<readonly LegendItem[]>();
  /** `vertical` (one per row, values right-aligned) or `horizontal` (wrapping keys). */
  readonly orientation = input<'vertical' | 'horizontal'>('vertical');
  /** Marker shape: dot (default), line (14×4 series swatch), dash (dashed line), square. */
  readonly marker = input<LegendMarker>('dot');
  /** Text size: `m` = 14px (vertical default), `s` = 12px (horizontal default). */
  readonly size = input<'m' | 's' | undefined>(undefined);
  /** Label colour (defaults to on-surface; set e.g. `var(--mu-on-primary-container)` on hero cards). */
  readonly textColor = input<string | undefined>(undefined);

  protected readonly resolvedSize = computed(() => this.size() ?? (this.orientation() === 'horizontal' ? 's' : 'm'));
  protected readonly rowGap = computed(() => (this.orientation() === 'horizontal' ? '6px 16px' : this.resolvedSize() === 's' ? '6px' : '8px'));
  protected readonly toneColor = toneColor;
}
