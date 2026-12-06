import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  booleanAttribute,
  computed,
  inject,
  input,
  model,
} from '@angular/core';
import { Icon } from '../icon/icon';
import { RadioGroup } from './radio-group';

/**
 * Radio button drawn with the mockups' glyphs (`radio_button_checked` /
 * `radio_button_unchecked`) in a 40px touch target. Inside `mu-radio-group` it is driven
 * by the group through `option`; standalone it exposes a `checked` model (clicking only
 * checks it). Projected text becomes part of the clickable control; as a trailing control
 * of a list row give it `label` / `labelledby` instead.
 *
 * @example
 * <mu-radio-group label="Conto" [(value)]="account">
 *   <mu-radio option="personal">Personale</mu-radio>
 *   <mu-radio option="joint">Cointestato</mu-radio>
 * </mu-radio-group>
 * <mu-radio [(checked)]="isDefault" label="Conto predefinito" />
 */
@Component({
  selector: 'mu-radio',
  imports: [Icon],
  template: `
    <button
      type="button"
      role="radio"
      class="control"
      [class.on]="isChecked()"
      [attr.aria-checked]="isChecked()"
      [attr.aria-label]="label() ?? null"
      [attr.aria-labelledby]="labelledby() ?? null"
      [attr.tabindex]="group ? group.tabIndexFor(option()) : null"
      [disabled]="disabled()"
      (click)="choose()"
    >
      <span class="target">
        <mu-icon class="glyph" [name]="isChecked() ? 'radio_button_checked' : 'radio_button_unchecked'" [size]="24" />
      </span>
      <span class="text"><ng-content /></span>
    </button>
  `,
  styleUrl: './selection-control.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Radio<T = string> {
  /** Value this radio represents inside a `mu-radio-group`. */
  readonly option = input<T>(undefined as unknown as T);
  /** Standalone checked state (ignored inside a group). */
  readonly checked = model(false);
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Accessible name when there is no projected text. */
  readonly label = input<string>();
  /** Id of the element that labels the radio. */
  readonly labelledby = input<string>();

  protected readonly group = inject<RadioGroup<T>>(RadioGroup, { optional: true });
  protected readonly isChecked = computed(() => (this.group ? this.group.value() === this.option() : this.checked()));

  constructor() {
    const group = this.group;
    if (group) {
      // Register after inputs are set (microtask), outside the change-detection pass.
      let registered: T;
      queueMicrotask(() => group.register((registered = this.option())));
      inject(DestroyRef).onDestroy(() => group.unregister(registered));
    }
  }

  protected choose(): void {
    if (this.group) this.group.select(this.option());
    else this.checked.set(true);
  }
}
