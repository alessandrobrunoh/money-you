import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { injectChartEntrance } from '../core/entrance';

/** One filled cell. `null` in the grid = empty slot (drawn with `emptyColor`). */
export interface HeatmapCell {
  /** CSS colour of the cell (category colour, or a shade picked by value). */
  color: string;
  /** `square` = rounded square (default), `round` = pill/circle (e.g. a different event kind). */
  shape?: 'square' | 'round';
  /** Accessible text for the cell, e.g. "Mercato". */
  label?: string;
}

/**
 * Grid heatmap of rounded cells with row labels on the left and column labels below
 * (7.3 "Quando si è svegliato": 4 time slots × 7 days, colour = trigger category).
 * Columns stretch to the container width. Pair with `mu-legend orientation="horizontal"`.
 *
 * @example
 * <mu-heatmap
 *   [rows]="['06', '12', '18', '24']"
 *   [columns]="['L', 'M', 'M', 'G', 'V', 'S', 'D']"
 *   [cells]="[
 *     [plan, plan, plan, plan, plan, null, null],
 *     [market, market, solo, market, market, null, plan],
 *     …
 *   ]"
 * />
 * // where plan = { color: 'var(--mu-primary)', label: 'Pianificata' },
 * //       solo = { color: 'var(--mu-tertiary)', shape: 'round', label: 'Da solo' }
 */
@Component({
  selector: 'mu-heatmap',
  templateUrl: './heatmap.html',
  styleUrl: './heatmap.scss',
  host: {
    role: 'img',
    '[attr.aria-label]': 'label()',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Heatmap {
  protected readonly enter = injectChartEntrance();

  /** Cells by row then column. */
  readonly cells = input.required<readonly (readonly (HeatmapCell | null)[])[]>();
  /** Row labels (left). */
  readonly rows = input<readonly string[]>([]);
  /** Column labels (below). */
  readonly columns = input<readonly string[]>([]);
  /** Cell height in px. */
  readonly cellHeight = input(32);
  /** Gap between cells in px. */
  readonly gap = input(6);
  /** Corner radius of square cells in px. */
  readonly radius = input(10);
  /** Colour of empty (null) cells. */
  readonly emptyColor = input('var(--mu-surface-container-highest)');
  /** Width of the row-label column in px. */
  readonly rowLabelWidth = input(24);
  /** Accessible description. Default: one sentence per row. */
  readonly ariaLabel = input<string | undefined>(undefined);

  protected readonly columnCount = computed(() =>
    Math.max(this.columns().length, ...this.cells().map((r) => r.length)),
  );

  protected readonly template = computed(() => {
    const rowLabels = this.rows().length ? `${this.rowLabelWidth()}px ` : '';
    return `${rowLabels}repeat(${this.columnCount()}, minmax(0, 1fr))`;
  });

  protected readonly label = computed(() => {
    const explicit = this.ariaLabel();
    if (explicit) return explicit;
    const cols = this.columns();
    return `Mappa di calore: ${this.cells()
      .map((row, r) => {
        const filled = row
          .map((c, i) => (c ? `${cols[i] ?? i + 1} ${c.label ?? ''}`.trim() : ''))
          .filter(Boolean)
          .join(', ');
        return `${this.rows()[r] ?? r + 1}: ${filled || 'nessuno'}`;
      })
      .join('; ')}`;
  });
}
