import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Standard screen content container ("Content" layer of every mockup): flex column,
 * `8px 16px 24px` padding and 14px gap between blocks.
 *
 * - `gap`: 12 / 14 (default) / 16 / 18 / 20 as in the mockups
 * - `fab`: extra bottom padding (96px) so a floating action button does not cover content. Automatic: whenever a
 *   floating `mu-fab` is on screen, every `mu-page` gets that padding (rule in `styles.scss`), so you rarely need it
 * - `padding`: override the CSS padding shorthand (e.g. `'40px 24px 0'` for 1.1 welcome)
 *
 * Put `mu-top-app-bar` (and `mu-tabs`) before it and `mu-bottom-actions` after it.
 *
 * @example
 * <mu-top-app-bar variant="large" title="Collegamenti" subtitle="3 piattaforme collegate" />
 * <mu-page fab>
 *   <mu-card>…</mu-card>
 *   <mu-section-header title="Altre" />
 *   <mu-list>…</mu-list>
 * </mu-page>
 */
@Component({
  selector: 'mu-page',
  template: `<ng-content />`,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--_gap);
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      padding: var(--mu-page-padding, 8px var(--mu-page-gutter) 24px);
    }
    :host(.fab) {
      padding-bottom: 96px;
    }
  `,
  host: {
    '[class.fab]': 'fab()',
    '[style.--_gap.px]': 'gap()',
    '[style.--mu-page-padding]': 'padding()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Page {
  /** Gap between blocks in px. Default 14. */
  readonly gap = input(14);
  /** Reserve space for a FAB (96px bottom padding). */
  readonly fab = input(false, { transform: booleanAttribute });
  /** CSS padding override. */
  readonly padding = input<string | undefined>(undefined);
}
