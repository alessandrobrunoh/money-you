import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input, model } from '@angular/core';
import { Icon } from '../icon/icon';

/**
 * Checkbox drawn with the same Material Symbols glyphs as the mockups (`check_box`,
 * `check_box_outline_blank`, `indeterminate_check_box`), inside a 40px circular touch
 * target with M3 state layers. With projected content the text becomes part of the
 * clickable control ("Non chiedere più su questo telefono", 1.5); without it, use it as
 * the trailing control of a list row and give it `label` / `labelledby`.
 * Compatible with Signal Forms (`checked` model).
 *
 * @example
 * <mu-checkbox [(checked)]="remember">Non chiedere più su questo telefono</mu-checkbox>
 * <mu-checkbox [(checked)]="cost.included" [label]="cost.name" />
 */
@Component({
  selector: 'mu-checkbox',
  imports: [Icon],
  template: `
    <button
      type="button"
      role="checkbox"
      class="control"
      [class.on]="checked() || indeterminate()"
      [attr.aria-checked]="indeterminate() ? 'mixed' : checked()"
      [attr.aria-label]="label() ?? null"
      [attr.aria-labelledby]="labelledby() ?? null"
      [disabled]="disabled()"
      (click)="toggle()"
    >
      <span class="target"><mu-icon class="glyph" [name]="glyph()" [size]="24" /></span>
      <span class="text"><ng-content /></span>
    </button>
  `,
  styleUrl: '../radio/selection-control.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Checkbox {
  /** Checked state (two-way bindable). */
  readonly checked = model(false);
  /** Mixed state; cleared on the next click. */
  readonly indeterminate = model(false);
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Accessible name when there is no projected text. */
  readonly label = input<string>();
  /** Id of the element that labels the checkbox. */
  readonly labelledby = input<string>();

  protected readonly glyph = computed(() =>
    this.indeterminate() ? 'indeterminate_check_box' : this.checked() ? 'check_box' : 'check_box_outline_blank',
  );

  protected toggle(): void {
    if (this.indeterminate()) {
      this.indeterminate.set(false);
      this.checked.set(true);
    } else {
      this.checked.update((v) => !v);
    }
  }
}
