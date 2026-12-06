import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * 1px separator in outline-variant (#CAC4D0).
 *
 * @example
 * <mu-divider />
 * <mu-divider [inset]="16" />          <!-- 16px inset on both sides -->
 * <mu-divider vertical />               <!-- inside a flex row -->
 * <mu-divider color="var(--mu-surface-container-highest)" [spacing]="8" />
 */
@Component({
  selector: 'mu-divider',
  template: ``,
  styles: `
    :host {
      display: block;
      flex-shrink: 0;
      height: 1px;
      margin: var(--_spacing) var(--_inset);
      background: var(--_color);
    }
    :host(.vertical) {
      align-self: stretch;
      width: 1px;
      height: auto;
      margin: var(--_inset) var(--_spacing);
    }
  `,
  host: {
    role: 'separator',
    '[attr.aria-orientation]': 'vertical() ? "vertical" : "horizontal"',
    '[class.vertical]': 'vertical()',
    '[style.--_inset.px]': 'inset()',
    '[style.--_spacing.px]': 'spacing()',
    '[style.--_color]': 'color()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Divider {
  /** Vertical divider (use in flex rows). */
  readonly vertical = input(false, { transform: booleanAttribute });
  /** Inset at both ends in px. Default 0. */
  readonly inset = input(0);
  /** Space before/after the line in px. Default 0. */
  readonly spacing = input(0);
  /** Line colour. Default outline-variant. */
  readonly color = input('var(--mu-outline-variant)');
}
