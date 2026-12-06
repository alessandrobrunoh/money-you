import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input, output, signal } from '@angular/core';
import { Icon } from '../icon/icon';
import { Menu, MenuItem } from '../menu/menu';

export type SplitButtonVariant = 'filled' | 'tonal' | 'outlined' | 'elevated';

const SIZES = {
  s: { h: 40, icon: 18, trailing: 36 },
  m: { h: 56, icon: 22, trailing: 48 },
  l: { h: 72, icon: 24, trailing: 60 },
} as const;

/**
 * M3 Expressive split button: a leading action plus a trailing chevron segment, joined
 * by a 2px gap with 6px inner corners (2.1 "Apri il piano"). While the menu is open the
 * trailing segment becomes fully round and the chevron flips.
 *
 * Pass `items` to get a built-in menu (`itemSelect`); otherwise listen to `menuClick`
 * and open your own UI (e.g. a bottom sheet).
 *
 * @example
 * <mu-split-button label="Apri il piano" icon="event_available" size="m"
 *   [items]="planActions" (primaryClick)="openPlan()" (itemSelect)="onAction($event.value)" />
 */
@Component({
  selector: 'mu-split-button',
  imports: [Icon, Menu],
  template: `
    <button type="button" class="seg lead" [disabled]="disabled()" (click)="primaryClick.emit()">
      @if (icon(); as name) {
        <mu-icon [name]="name" [size]="dims().icon" />
      }
      <span>{{ label() }}</span>
    </button>
    <button
      type="button"
      class="seg trail"
      [class.open]="open()"
      [disabled]="disabled()"
      [attr.aria-label]="menuLabel()"
      [attr.aria-haspopup]="items() ? 'menu' : null"
      [attr.aria-expanded]="items() ? open() : null"
      (click)="onTrailing(menu)"
    >
      <mu-icon class="chevron" name="keyboard_arrow_down" [size]="dims().icon" />
    </button>
    <mu-menu #menu [items]="items() ?? []" [(open)]="open" align="end" (itemSelect)="itemSelect.emit($event)" />
  `,
  styleUrl: './split-button.scss',
  host: {
    '[class]': '"mu-split mu-split--" + variant()',
    '[style.--_h.px]': 'dims().h',
    '[style.--_tw.px]': 'dims().trailing',
    '[style.font-size.px]': 'size() === "l" ? 22 : size() === "m" ? 16 : 14',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SplitButton {
  /** Text of the leading action. */
  readonly label = input.required<string>();
  /** Leading icon of the main action. */
  readonly icon = input<string>();
  readonly variant = input<SplitButtonVariant>('filled');
  /** Height: `s` 40 · `m` 56 · `l` 72. */
  readonly size = input<'s' | 'm' | 'l'>('m');
  /** Accessible name of the chevron segment. */
  readonly menuLabel = input('Altre opzioni');
  /** Optional menu entries; when set the chevron opens a built-in `mu-menu`. */
  readonly items = input<readonly MenuItem<any>[]>();
  readonly disabled = input(false, { transform: booleanAttribute });

  /** Main action clicked. */
  readonly primaryClick = output<void>();
  /** Chevron clicked (always emitted, with or without `items`). */
  readonly menuClick = output<void>();
  /** A built-in menu entry was chosen. */
  readonly itemSelect = output<MenuItem<any>>();

  protected readonly open = signal(false);
  protected readonly dims = computed(() => SIZES[this.size()]);

  protected onTrailing(menu: Menu): void {
    this.menuClick.emit();
    if (this.items()) menu.toggle();
  }
}
