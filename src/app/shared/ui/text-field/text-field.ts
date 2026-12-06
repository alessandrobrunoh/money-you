import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  booleanAttribute,
  computed,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Icon } from '../icon/icon';

let nextId = 0;

/**
 * M3 outlined text field as drawn in the mockups (16px corners, 56px tall, label above
 * the value): 1.4 Email/Password, 3.6 Quantità "pz" / Prezzo "€" / Data, 5.6 parameters,
 * 6.2 Nome/Importo/Entro, 8.3, 8.5. The label floats inside the field when empty and
 * unfocused; focus draws a 2px primary outline. Compatible with Signal Forms (`value` model).
 *
 * - `type="password"` adds a show/hide toggle automatically.
 * - `suffix` / `prefix` render unit text ("pz", "€"); `trailingIcon` an icon (clickable
 *   with `trailingAction`, emitting `trailingClick`).
 * - `error` (non-empty string) switches to the error colours and replaces `supportingText`.
 * - `strong` renders the value semibold (5.6 "€ 12.480").
 * - `multiline` uses an auto-growing textarea (`rows` = minimum rows).
 *
 * @example
 * <mu-text-field label="Email" type="email" autocomplete="email" leadingIcon="mail" [(value)]="email" />
 * <mu-text-field label="Password principale" type="password" leadingIcon="lock" [(value)]="pwd" />
 * <mu-text-field label="Quantità" inputmode="decimal" suffix="pz" [(value)]="qty" />
 * <mu-text-field label="Entro" trailingIcon="calendar_month" trailingAction (trailingClick)="pickDate()" [(value)]="due" />
 */
@Component({
  selector: 'mu-text-field',
  imports: [Icon],
  templateUrl: './text-field.html',
  styleUrl: './text-field.scss',
  host: {
    '[class.focused]': 'focused()',
    '[class.floated]': 'floated()',
    '[class.invalid]': 'invalid()',
    '[class.disabled]': 'disabled()',
    '[class.strong]': 'strong()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TextField {
  /** Field value (two-way bindable). */
  readonly value = model('');
  /** Floating label (also the accessible name). */
  readonly label = input<string>();
  readonly type = input<'text' | 'email' | 'password' | 'number' | 'tel' | 'url' | 'search' | 'date' | 'month' | 'time'>('text');
  readonly inputmode = input<'text' | 'decimal' | 'numeric' | 'tel' | 'email' | 'url' | 'search' | 'none'>();
  readonly placeholder = input<string>();
  readonly autocomplete = input<string>();
  readonly name = input<string>();
  readonly maxlength = input<number>();
  readonly leadingIcon = input<string>();
  readonly trailingIcon = input<string>();
  /** Makes `trailingIcon` a button that emits `trailingClick`. */
  readonly trailingAction = input(false, { transform: booleanAttribute });
  /** Accessible name of the trailing action button. */
  readonly trailingLabel = input<string>();
  /** Unit text before the value. */
  readonly prefix = input<string>();
  /** Unit text after the value ("pz", "€"). */
  readonly suffix = input<string>();
  /** Helper text under the field. */
  readonly supportingText = input<string>();
  /** Error message; when non-empty the field is invalid. */
  readonly error = input<string | null>();
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly readonly = input(false, { transform: booleanAttribute });
  readonly required = input(false, { transform: booleanAttribute });
  /** Semibold value text. */
  readonly strong = input(false, { transform: booleanAttribute });
  /** Auto-growing textarea instead of a single-line input. */
  readonly multiline = input(false, { transform: booleanAttribute });
  /** Minimum rows of the multiline variant. */
  readonly rows = input(3);

  readonly trailingClick = output<void>();
  /** Enter pressed in a single-line field. */
  readonly enter = output<string>();
  /** Focus left the field. */
  readonly blurred = output<void>();

  protected readonly id = `mu-tf-${nextId++}`;
  protected readonly focused = signal(false);
  protected readonly reveal = signal(false);
  protected readonly invalid = computed(() => !!this.error());
  protected readonly support = computed(() => this.error() || this.supportingText());
  protected readonly inputType = computed(() => (this.type() === 'password' && this.reveal() ? 'text' : this.type()));
  protected readonly floated = computed(
    () =>
      this.focused() ||
      this.value() !== '' ||
      !!this.placeholder() ||
      !!this.prefix() ||
      ['date', 'month', 'time'].includes(this.type()),
  );

  private readonly control = viewChild<ElementRef<HTMLInputElement | HTMLTextAreaElement>>('control');

  /** Moves focus into the field. */
  focus(): void {
    this.control()?.nativeElement.focus();
  }

  protected onInput(e: Event): void {
    this.value.set((e.target as HTMLInputElement).value);
  }

  protected onBlur(): void {
    this.focused.set(false);
    this.blurred.emit();
  }
}
