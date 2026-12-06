import { ChangeDetectionStrategy, Component, booleanAttribute, input, model } from '@angular/core';
import { Icon } from '../icon/icon';

/**
 * M3 switch (52×32). On: primary track with a white 24px thumb carrying a check
 * (1.8, 1.9, 2.6, 5.6, 7.1). Off: outlined track with a small 16px thumb. The thumb grows
 * while pressed and slides with a spring. Compatible with Signal Forms (`checked` model).
 *
 * Give it an accessible name with `label`, or point `labelledby` at the row title when the
 * switch is the trailing control of a list item.
 *
 * @example
 * <mu-switch [(checked)]="hideAmounts" label="Nascondi importi" />
 * <span id="wipe-title">Cancella dati locali</span>
 * <mu-switch [(checked)]="wipe" labelledby="wipe-title" />
 */
@Component({
  selector: 'mu-switch',
  imports: [Icon],
  template: `
    <button
      type="button"
      role="switch"
      class="track"
      [class.on]="checked()"
      [attr.aria-checked]="checked()"
      [attr.aria-label]="label() ?? null"
      [attr.aria-labelledby]="labelledby() ?? null"
      [disabled]="disabled()"
      (click)="checked.set(!checked())"
    >
      <span class="thumb">
        @if (icons()) {
          <mu-icon class="glyph" name="check" [size]="16" />
        }
      </span>
    </button>
  `,
  styleUrl: './switch.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Switch {
  /** On/off state (two-way bindable). */
  readonly checked = model(false);
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Accessible name. */
  readonly label = input<string>();
  /** Id of the element that labels the switch. */
  readonly labelledby = input<string>();
  /** Show the check glyph in the thumb when on. */
  readonly icons = input(true, { transform: booleanAttribute });
}
