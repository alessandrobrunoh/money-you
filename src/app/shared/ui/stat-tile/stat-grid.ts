import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Equal-width grid for tiles and small cards (8px gap by default). Children stretch to the same
 * height per row, like the mockups' "Grid Row" (2 columns) and header metric rows (3 columns).
 *
 * @example
 * <mu-stat-grid>…4 tiles → 2×2…</mu-stat-grid>
 * <mu-stat-grid [columns]="3">…</mu-stat-grid>
 */
@Component({
  selector: 'mu-stat-grid',
  template: `<ng-content />`,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(var(--_cols), minmax(0, 1fr));
      gap: var(--_gap);
      width: 100%;
    }
  `,
  host: {
    '[style.--_cols]': 'columns()',
    '[style.--_gap.px]': 'gap()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatGrid {
  /** Number of columns. Default 2. */
  readonly columns = input(2);
  /** Gap in px. Default 8. */
  readonly gap = input(8);
}
