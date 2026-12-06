import { ChangeDetectionStrategy, Component, booleanAttribute, input, model, output } from '@angular/core';
import { Icon } from '../icon/icon';

export type ChipKind = 'assist' | 'filter' | 'input' | 'suggestion';
export type ChipTone = 'outlined' | 'surface' | 'container';

/**
 * M3 chip (32px, 8px corners), applied as an attribute on a native `<button>` or `<a>`.
 * The attribute value is the kind (empty = `assist`):
 *
 * - `filter` — toggles `selected` on click; selected = secondary-container + leading check.
 * - `assist` / `suggestion` — action chips, optional leading `icon` (primary coloured).
 * - `input` — shows a trailing ✕; clicking it, Backspace or Delete emits `remove`.
 *
 * `tone` sets the unselected container: `outlined` (default, 1px outline-variant),
 * `surface` (white, for chips on tinted cards) or `container` (surface-container).
 * Use `trailingIcon="arrow_drop_down"` for dropdown-looking chips (or `mu-select`).
 * Inside `mu-chip-set` selection is managed by the set.
 *
 * @example
 * <button mu-chip="filter" [(selected)]="onlyEtf">ETF</button>
 * <button mu-chip icon="stars">Sono troppo esposto?</button>
 * <button mu-chip tone="surface" icon="memory">Semiconduttori</button>
 * <button mu-chip="input" (remove)="drop(tag)">{{ tag }}</button>
 */
@Component({
  selector: 'button[mu-chip], a[mu-chip]',
  imports: [Icon],
  template: `
    @if (kind() === 'filter') {
      <span class="lead check" [class.on]="selected()"><mu-icon name="check" [size]="18" /></span>
    }
    @if (icon() && !(kind() === 'filter' && selected())) {
      <mu-icon class="lead icon" [name]="icon()!" [size]="18" />
    }
    <span class="label"><ng-content /></span>
    @if (trailingIcon(); as name) {
      <mu-icon class="trail" [name]="name" [size]="18" />
    }
    @if (kind() === 'input') {
      <mu-icon class="trail remove" name="close" [size]="18" (click)="onRemove($event)" />
    }
  `,
  styleUrl: './chip.scss',
  host: {
    '[class]': '"mu-chip mu-chip--" + kind() + " mu-chip--" + tone()',
    '[class.mu-chip--selected]': 'selected()',
    '[class.mu-chip--lead]': '!!icon() || (kind() === "filter" && selected())',
    '[class.mu-chip--trail]': 'kind() === "input"',
    '[attr.aria-pressed]': 'kind() === "filter" && !managed() ? selected() : null',
    '(click)': 'onClick()',
    '(keydown.backspace)': 'onKeyRemove($event)',
    '(keydown.delete)': 'onKeyRemove($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Chip {
  /** Chip kind through the attribute value: `mu-chip="filter"`. */
  readonly kind = input<ChipKind, ChipKind | ''>('assist', { alias: 'mu-chip', transform: (v) => v || 'assist' });
  /** Unselected container style. */
  readonly tone = input<ChipTone>('outlined');
  /** Leading icon (hidden on a selected filter chip, which shows the check). */
  readonly icon = input<string>();
  /** Trailing icon, e.g. `arrow_drop_down`. */
  readonly trailingIcon = input<string>();
  /** Selected state (filter chips). Two-way bindable. */
  readonly selected = model(false);
  /** Set by `mu-chip-set`: selection is handled by the set, not by the chip. */
  readonly managed = input(false, { transform: booleanAttribute });
  /** Input chips: the ✕, Backspace or Delete was used. */
  readonly remove = output<void>();

  protected onClick(): void {
    if (this.kind() === 'filter' && !this.managed()) this.selected.update((v) => !v);
  }

  protected onRemove(e: Event): void {
    e.stopPropagation();
    this.remove.emit();
  }

  protected onKeyRemove(e: Event): void {
    if (this.kind() !== 'input') return;
    e.preventDefault();
    this.remove.emit();
  }
}
