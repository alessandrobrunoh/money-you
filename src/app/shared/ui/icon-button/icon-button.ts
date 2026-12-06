import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input, model } from '@angular/core';
import { Icon } from '../icon/icon';

export type IconButtonVariant = 'standard' | 'filled' | 'tonal' | 'outlined' | 'glass';

/**
 * M3 icon button, applied as an attribute on a native `<button>` or `<a>`.
 * The attribute value is the variant (empty = `standard`).
 *
 * `size` is the container size in px; mockups use 48 (app bar, default), 44 (composer),
 * 40 (feedback / send), 36 and 32 (compact rows). The glyph size is derived from it
 * unless `iconSize` is set. Always give it an accessible name via `label` (or `aria-label`).
 *
 * With `toggle`, clicking flips the `selected` model and exposes `aria-pressed`; the
 * selected state fills the glyph and uses the variant's selected colours.
 *
 * @example
 * <button mu-icon-button icon="arrow_back" label="Indietro" (click)="back()"></button>
 * <button mu-icon-button="filled" icon="arrow_upward" [size]="40" label="Invia"></button>
 * <button mu-icon-button="tonal" icon="mic" [size]="36" label="Detta"></button>
 * <button mu-icon-button icon="star" toggle [(selected)]="fav" label="Preferito"></button>
 */
@Component({
  selector: 'button[mu-icon-button], a[mu-icon-button]',
  imports: [Icon],
  template: `<mu-icon [name]="icon()" [size]="glyph()" [filled]="selected()" />`,
  styleUrl: './icon-button.scss',
  host: {
    '[class]': '"mu-ibtn mu-ibtn--" + variant()',
    '[class.mu-ibtn--selected]': 'selected()',
    '[style.--_size.px]': 'size()',
    '[attr.aria-label]': 'label() ?? null',
    '[attr.title]': 'label() ?? null',
    '[attr.aria-pressed]': 'toggle() ? selected() : null',
    '(click)': 'onClick()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IconButton {
  /** Visual variant, set through the attribute value: `mu-icon-button="tonal"`. */
  readonly variant = input<IconButtonVariant, IconButtonVariant | ''>('standard', {
    alias: 'mu-icon-button',
    transform: (v) => v || 'standard',
  });
  /** Material Symbols icon name. */
  readonly icon = input.required<string>();
  /** Accessible name (also used as tooltip). */
  readonly label = input<string>();
  /** Container size in px (32–56). */
  readonly size = input(48);
  /** Explicit glyph size; derived from `size` when omitted. */
  readonly iconSize = input<number>();
  /** Makes the button a toggle (`aria-pressed`). */
  readonly toggle = input(false, { transform: booleanAttribute });
  /** Selected state (two-way bindable). */
  readonly selected = model(false);

  protected readonly glyph = computed(() => {
    const explicit = this.iconSize();
    if (explicit) return explicit;
    const s = this.size();
    return s >= 44 ? 24 : s >= 36 ? 20 : 18;
  });

  protected onClick(): void {
    if (this.toggle()) this.selected.update((v) => !v);
  }
}
