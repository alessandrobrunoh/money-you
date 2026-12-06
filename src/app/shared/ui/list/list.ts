import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type ListSurface = 'low' | 'lowest' | 'surface' | 'high';

const SURFACES: Record<ListSurface, string> = {
  low: 'var(--mu-surface-container-low)',
  lowest: 'var(--mu-surface-container-lowest)',
  surface: 'var(--mu-surface-container)',
  high: 'var(--mu-surface-container-high)',
};

/**
 * M3 Expressive segmented list: items separated by small gaps, large outer corners on the
 * first/last item and small inner corners (`rounded-[20px_20px_4px_4px]` … `rounded-[4px_4px_20px_20px]`).
 * Children are `mu-list-item`s (also `<a mu-list-item>` / `<button mu-list-item>`).
 *
 * Defaults match the mockups: 2px gap, 20px outer / 4px inner radius, items on
 * surface-container-low (#F7F2FA). Inside a surface card use `surface="lowest"` (white items, 2.1
 * "ETF core sotto il target") and, for the compact permission list of 3.1, `[radius]="16"`.
 *
 * @example
 * <mu-list>
 *   <mu-list-item headline="PIN a 6 cifre" supporting="Richiesto all'apertura">
 *     <mu-list-icon leading icon="pin" />
 *     <mu-switch trailing [(checked)]="pin" />
 *   </mu-list-item>
 *   <a mu-list-item routerLink="/sicurezza/blocco" headline="Blocco automatico" supporting="Dopo 1 min" chevron>
 *     <mu-list-icon leading icon="timer" shape="flower" />
 *   </a>
 * </mu-list>
 *
 * <!-- 8.3 option list: 4px gap, 24/6 radii -->
 * <mu-list [gap]="4" [radius]="24" [innerRadius]="6"> … </mu-list>
 */
@Component({
  selector: 'mu-list',
  template: `<ng-content />`,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--mu-list-gap);
      width: 100%;
    }
  `,
  host: {
    role: 'list',
    '[style.--mu-list-gap.px]': 'gap()',
    '[style.--mu-list-outer.px]': 'radius()',
    '[style.--mu-list-inner.px]': 'innerRadius()',
    '[style.--mu-list-bg]': 'surfaces[surface()]',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class List {
  /** Gap between items in px. Default 2. */
  readonly gap = input(2);
  /** Outer corner radius (first/last item) in px. Default 20. */
  readonly radius = input(20);
  /** Inner corner radius in px. Default 4. */
  readonly innerRadius = input(4);
  /** Default item background. Default `low` (surface-container-low). */
  readonly surface = input<ListSurface>('low');

  protected readonly surfaces = SURFACES;
}
