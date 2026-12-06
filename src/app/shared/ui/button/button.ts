import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';

export type ButtonVariant = 'filled' | 'tonal' | 'tertiary' | 'outlined' | 'text' | 'elevated' | 'danger';
export type ButtonSize = 'xs' | 's' | 'm' | 'l';

const ICON_SIZE: Record<ButtonSize, number> = { xs: 18, s: 18, m: 22, l: 24 };

/**
 * M3 Expressive common button, applied as an attribute on a native `<button>` or `<a>`.
 * The attribute value is the variant (empty = `filled`).
 *
 * Sizes follow the mockups: `xs` 32px, `s` 40px (default, inline actions), `m` 56px
 * (bottom actions), `l` 72px (hero CTA such as "Continua"). Pressing briefly morphs the
 * fully-rounded shape to a squarer one (expressive spring).
 *
 * @example
 * <button mu-button size="l" full>Continua</button>
 * <button mu-button="tonal" size="m" icon="key">Usa chiave di sicurezza</button>
 * <button mu-button="danger" size="m" full icon="crisis_alert">Telefono rubato? Disconnetti tutto</button>
 * <a mu-button="outlined" routerLink="/plans">Modifica</a>
 * <button mu-button="text" trailingIcon="arrow_forward">Dettaglio</button>
 */
@Component({
  selector: 'button[mu-button], a[mu-button]',
  imports: [Icon],
  template: `
    @if (icon(); as name) {
      <mu-icon class="mu-btn-icon" [name]="name" [size]="iconSize()" />
    }
    <span class="mu-btn-label"><ng-content /></span>
    @if (trailingIcon(); as name) {
      <mu-icon class="mu-btn-icon" [name]="name" [size]="iconSize()" />
    }
  `,
  styleUrl: './button.scss',
  host: {
    class: 'mu-btn',
    '[class]': '"mu-btn--" + variant() + " mu-btn--" + size()',
    '[class.mu-btn--full]': 'full()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Button {
  /** Visual variant, set through the attribute value: `mu-button="tonal"`. */
  readonly variant = input<ButtonVariant, ButtonVariant | ''>('filled', {
    alias: 'mu-button',
    transform: (v) => v || 'filled',
  });
  /** Height: `xs` 32 · `s` 40 · `m` 56 · `l` 72. */
  readonly size = input<ButtonSize>('s');
  /** Leading Material Symbols icon name. */
  readonly icon = input<string>();
  /** Trailing Material Symbols icon name. */
  readonly trailingIcon = input<string>();
  /** Stretch to the full width of the container. */
  readonly full = input(false, { transform: booleanAttribute });

  protected readonly iconSize = computed(() => ICON_SIZE[this.size()]);
}
