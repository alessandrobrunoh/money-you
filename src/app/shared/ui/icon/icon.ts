import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Material Symbols Rounded icon (same set used by the mockups).
 *
 * <mu-icon name="arrow_back" />
 * <mu-icon name="star" [size]="20" filled />
 *
 * Colour is inherited from `color` (currentColor) unless `color` is set.
 */
@Component({
  selector: 'mu-icon',
  template: `{{ name() }}`,
  host: {
    'aria-hidden': 'true',
    '[style.font-size.px]': 'size()',
    '[style.color]': 'color()',
    '[style.font-variation-settings]': 'variation()',
  },
  styles: `
    :host {
      font-family: 'Material Symbols Rounded';
      font-weight: normal;
      font-style: normal;
      line-height: 1;
      letter-spacing: normal;
      text-transform: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      width: 1em;
      height: 1em;
      overflow: hidden;
      white-space: nowrap;
      word-wrap: normal;
      direction: ltr;
      user-select: none;
      -webkit-font-feature-settings: 'liga';
      -webkit-font-smoothing: antialiased;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Icon {
  /** Material Symbols ligature name, e.g. `arrow_back`. */
  readonly name = input.required<string>();
  /** Size in px (mockups mostly use 18, 20, 24). */
  readonly size = input(24);
  /** Optional explicit colour (CSS value or var()). Defaults to currentColor. */
  readonly color = input<string | undefined>(undefined);
  /** Filled variant of the symbol. */
  readonly filled = input(false, { transform: (v: boolean | '') => v === '' || v });
  /** Stroke weight (300–500). */
  readonly weight = input(400);

  protected readonly variation = computed(
    () => `'FILL' ${this.filled() ? 1 : 0}, 'wght' ${this.weight()}, 'GRAD' 0, 'opsz' ${Math.min(48, Math.max(20, this.size()))}`,
  );
}
