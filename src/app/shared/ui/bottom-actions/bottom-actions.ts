import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Sticky footer holding the screen's main buttons ("Bottom Actions" layer, 24 screens):
 * surface background, `12px 16px 28px` padding, 8px gap. Children stack vertically; wrap
 * side-by-side buttons in an element with the `row` attribute (each child gets equal width),
 * or set `row` on the component itself.
 *
 * @example
 * <mu-bottom-actions>
 *   <button mu-button size="l" icon="check">Salva posizione</button>
 *   <button mu-button="text">Torna alla bozza</button>
 * </mu-bottom-actions>
 *
 * <mu-bottom-actions row>
 *   <button mu-button="outlined">Modifica</button>
 *   <button mu-button>Continua</button>
 * </mu-bottom-actions>
 */
@Component({
  selector: 'mu-bottom-actions',
  template: `<ng-content />`,
  styles: `
    :host {
      position: sticky;
      bottom: 0;
      z-index: 5;
      display: flex;
      flex-direction: column;
      gap: 8px;
      box-sizing: border-box;
      width: 100%;
      margin-top: auto;
      padding: 12px var(--mu-page-gutter) calc(28px + env(safe-area-inset-bottom));
      background: var(--mu-surface);
    }
    :host(.row),
    :host ::ng-deep > [row] {
      flex-direction: row;
    }
    :host ::ng-deep > [row] {
      display: flex;
      gap: 8px;
    }
    :host(.row) ::ng-deep > *,
    :host ::ng-deep > [row] > * {
      flex: 1 1 0;
      min-width: 0;
    }
  `,
  host: {
    '[class.row]': 'row()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BottomActions {
  /** Lay children side by side with equal widths. */
  readonly row = input(false, { transform: booleanAttribute });
}
