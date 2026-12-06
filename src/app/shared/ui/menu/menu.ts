import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { Icon } from '../icon/icon';

/** One entry of a `mu-menu`. */
export interface MenuItem<T = string> {
  value: T;
  label: string;
  icon?: string;
  /** Secondary text shown on the right (e.g. a shortcut or an amount). */
  meta?: string;
  disabled?: boolean;
  /** Renders the item in the error colour (destructive action). */
  danger?: boolean;
}

/**
 * M3 Expressive menu rendered in the top layer (Popover API), positioned under an anchor
 * element. Light-dismiss and Escape close it; ArrowUp/ArrowDown/Home/End move focus.
 * Usually used through `mu-select` or `mu-split-button`, but it can be driven directly.
 *
 * @example
 * <!-- the anchor defaults to the element placed right before <mu-menu> -->
 * <button mu-icon-button icon="more_vert" label="Altro" (click)="menu.toggle()"></button>
 * <mu-menu #menu [items]="items" (itemSelect)="run($event.value)" />
 */
@Component({
  selector: 'mu-menu',
  imports: [Icon],
  template: `
    <div class="list" role="menu" [attr.aria-label]="label() ?? null">
      @for (item of items(); track item.value) {
        <button
          type="button"
          class="item"
          [class.selected]="item.value === selected()"
          [class.danger]="item.danger"
          [attr.role]="selected() !== undefined ? 'menuitemradio' : 'menuitem'"
          [attr.aria-checked]="selected() !== undefined ? item.value === selected() : null"
          [disabled]="item.disabled"
          (click)="choose(item)"
        >
          @if (item.value === selected()) {
            <mu-icon name="check" [size]="20" />
          } @else if (item.icon) {
            <mu-icon [name]="item.icon" [size]="20" />
          }
          <span class="text">{{ item.label }}</span>
          @if (item.meta) {
            <span class="meta">{{ item.meta }}</span>
          }
        </button>
      }
    </div>
  `,
  styleUrl: './menu.scss',
  host: {
    popover: 'auto',
    '(toggle)': 'onToggle($event)',
    '(keydown)': 'onKeydown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Menu {
  /** Entries. */
  readonly items = input.required<readonly MenuItem<any>[]>();
  /** Element the menu is attached to. Defaults to the element right before `<mu-menu>`. */
  readonly anchor = input<HTMLElement | { nativeElement: HTMLElement }>();
  /** Open state (two-way bindable). */
  readonly open = model(false);
  /** Value shown as selected (adds a check and `menuitemradio` semantics). */
  readonly selected = input<unknown>(undefined);
  /** Horizontal alignment relative to the anchor. */
  readonly align = input<'start' | 'end'>('start');
  /** Accessible name. */
  readonly label = input<string>();
  /** Emits the chosen item; the menu then closes. */
  readonly itemSelect = output<MenuItem<any>>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private closedAt = 0;

  /**
   * Toggles the menu from the anchor's click handler. Ignores the click that follows a
   * light-dismiss on the same anchor, so the menu does not immediately reopen.
   */
  toggle(): void {
    const domOpen = this.host.matches(':popover-open');
    if (this.open() && !domOpen) {
      // light-dismissed by this very click, toggle event not delivered yet
      this.open.set(false);
      return;
    }
    if (!this.open() && performance.now() - this.closedAt < 300) return;
    this.open.set(!this.open());
  }

  constructor() {
    afterRenderEffect(() => {
      const open = this.open();
      const el = this.host;
      const isOpen = el.matches(':popover-open');
      if (open && !isOpen) {
        el.showPopover();
        this.position();
        (el.querySelector<HTMLElement>('.item.selected:not(:disabled)') ?? el.querySelector<HTMLElement>('.item:not(:disabled)'))?.focus();
      } else if (!open && isOpen) {
        el.hidePopover();
      }
    });
  }

  protected choose(item: MenuItem<any>): void {
    this.itemSelect.emit(item);
    this.open.set(false);
    this.anchorEl().focus();
  }

  protected onToggle(e: Event): void {
    const open = (e as ToggleEvent).newState === 'open';
    // remember light-dismiss closures (not the ones we requested through the model)
    if (!open && this.open()) this.closedAt = performance.now();
    if (open !== this.open()) this.open.set(open);
  }

  protected onKeydown(e: KeyboardEvent): void {
    const items = [...this.host.querySelectorAll<HTMLElement>('.item:not(:disabled)')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (i + 1) % items.length;
    else if (e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'Tab') this.open.set(false);
    if (next >= 0) {
      e.preventDefault();
      items[next]?.focus();
    }
  }

  private anchorEl(): HTMLElement {
    const a = this.anchor();
    if (a instanceof HTMLElement) return a;
    if (a?.nativeElement) return a.nativeElement;
    return (this.host.previousElementSibling as HTMLElement | null) ?? this.host.parentElement ?? this.host;
  }

  private position(): void {
    const r = this.anchorEl().getBoundingClientRect();
    const el = this.host;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let left = this.align() === 'end' ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    let top = r.bottom + 4;
    if (top + h > vh - 8 && r.top - h - 4 > 8) top = r.top - h - 4;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.minWidth = `${Math.max(112, r.width)}px`;
  }
}
