import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { Chip, ChipTone } from '../chip/chip';
import { Menu, MenuItem } from '../menu/menu';

/**
 * Compact dropdown that looks like an outlined chip with a trailing ▾
 * (2.3 "2025 ▾", 2.5 "Oggi ▾"). Clicking opens a `mu-menu` with the options; the chosen
 * value is shown in the chip. Keyboard: Enter/Space/ArrowDown open, arrows move, Esc closes.
 *
 * @example
 * <mu-select label="Periodo" [options]="[{ value: 'today', label: 'Oggi' }, { value: 'week', label: 'Settimana' }]"
 *   [(value)]="period" />
 */
@Component({
  selector: 'mu-select',
  imports: [Chip, Menu],
  template: `
    <button
      type="button"
      mu-chip
      [tone]="tone()"
      [icon]="icon()"
      trailingIcon="arrow_drop_down"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      [attr.aria-label]="label() ? label() + ': ' + current() : null"
      [class.open]="open()"
      (click)="menu.toggle()"
      (keydown.arrowdown)="$event.preventDefault(); open.set(true)"
    >
      {{ current() }}
    </button>
    <mu-menu #menu [items]="options()" [selected]="value()" [(open)]="open" [label]="label()" (itemSelect)="value.set($event.value)" />
  `,
  styles: `
    :host {
      display: inline-flex;
    }
    button ::ng-deep .trail {
      transition: transform var(--mu-dur-medium) var(--mu-ease-spring);
    }
    button.open ::ng-deep .trail {
      transform: rotate(180deg);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Select<T = string> {
  /** Choices. */
  readonly options = input.required<readonly MenuItem<T>[]>();
  /** Selected value (two-way bindable). */
  readonly value = model<T>(null as unknown as T);
  /** Accessible name (e.g. "Periodo"). */
  readonly label = input<string>();
  /** Text shown when nothing is selected. */
  readonly placeholder = input('Seleziona');
  /** Optional leading icon. */
  readonly icon = input<string>();
  readonly tone = input<ChipTone>('outlined');

  protected readonly open = signal(false);
  protected readonly current = computed(
    () => this.options().find((o) => o.value === this.value())?.label ?? this.placeholder(),
  );
}
