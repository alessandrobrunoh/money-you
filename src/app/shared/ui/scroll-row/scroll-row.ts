import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Horizontal scroller for chip rows and carousels that run off the right edge (2.2 category chips,
 * 3.3 platform chips, 4.1 diff chips). It bleeds into the page gutters so items scroll edge to
 * edge while the first item stays aligned with the content (16px). Scrollbar hidden.
 *
 * @example
 * <mu-scroll-row>
 *   @for (c of categories; track c.id) { <button mu-chip …>{{ c.label }}</button> }
 * </mu-scroll-row>
 * <mu-scroll-row [gap]="8" snap>…cards…</mu-scroll-row>
 * <mu-scroll-row [bleed]="0">…inside a card…</mu-scroll-row>
 */
@Component({
  selector: 'mu-scroll-row',
  template: `<ng-content />`,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: var(--_gap);
      margin-inline: calc(var(--_bleed) * -1);
      padding-inline: var(--_bleed);
      scroll-padding-inline: var(--_bleed);
      overflow-x: auto;
      overflow-y: hidden; /* children's invisible 48px hit areas must not make the row scroll vertically */
      overscroll-behavior-x: contain;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
    }
    :host::-webkit-scrollbar {
      display: none;
    }
    :host(.snap) {
      scroll-snap-type: x mandatory;
    }
    :host ::ng-deep > * {
      flex-shrink: 0;
    }
    :host(.snap) ::ng-deep > * {
      scroll-snap-align: start;
    }
  `,
  host: {
    '[class.snap]': 'snap()',
    '[style.--_gap.px]': 'gap()',
    '[style.--_bleed.px]': 'bleed()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScrollRow {
  /** Gap between items in px. Default 8. */
  readonly gap = input(8);
  /** How far the row extends into the side gutters, in px. Default 16 (page gutter). */
  readonly bleed = input(16);
  /** Snap items to the start edge while scrolling. */
  readonly snap = input(false, { transform: booleanAttribute });
}
