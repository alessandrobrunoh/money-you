import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { Shape } from '../shape/shape';
import { ShapeName } from '../shape/shape-paths';
import { MU_TONES, MuTone, soften } from '../tone/tone';

export type ListIconTone = MuTone | 'glass' | 'lowest';

/**
 * Leading visual for list items and cards: an icon (or a short glyph) on a tonal expressive shape,
 * or a coloured category bar (`shape="bar"`, as in 2.2 "Altre categorie").
 *
 * Colour rules from the mockups:
 * - `tone="secondary"` (default): #E8DEF8 background, #1D192B icon
 * - `success` / `warning` / `error` / `primary` / `tertiary` / `neutral`: soft container + strong icon
 *   (e.g. warning → #FFDDB8 + #8B5000)
 * - `filled`: strong background + white icon (goal icons, agent burst)
 * - `color="var(--mu-cat-crypto)"`: category colour at 20% as background, full colour icon
 * - `glass`: translucent white (on coloured cards), `lowest`: white
 *
 * @example
 * <mu-list-icon icon="pin" />                                         <!-- 40px circle -->
 * <mu-list-icon icon="lock" shape="cookie" color="var(--mu-primary)" />
 * <mu-list-icon icon="receipt_long" tone="warning" />
 * <mu-list-icon icon="health_and_safety" shape="cookie" tone="success" filled [size]="56" [iconSize]="28" />
 * <mu-list-icon shape="bar" color="var(--mu-cat-etf)" />              <!-- 12×32 category bar -->
 * <mu-list-icon tone="neutral"><span class="mu-title-s">₿</span></mu-list-icon>
 */
@Component({
  selector: 'mu-list-icon',
  imports: [Icon, Shape],
  template: `
    @if (shape() === 'bar') {
      <span class="bar" [style.background]="color() ?? colors().fg"></span>
    } @else {
      <mu-shape [shape]="$any(shape())" [size]="size()" [color]="colors().bg" [contentColor]="colors().fg">
        @if (icon()) {
          <mu-icon [name]="icon()!" [size]="resolvedIconSize()" [filled]="iconFilled()" />
        }
        <ng-content />
      </mu-shape>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      flex-shrink: 0;
    }
    .bar {
      width: 12px;
      height: 32px;
      border-radius: 5px;
    }
  `,
  host: { 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListIcon {
  /** Material Symbols name. Omit to project a glyph/initials instead. */
  readonly icon = input<string | undefined>(undefined);
  /** Shape (mockup names) or `bar` for a 12×32 category bar. Default `circle`. */
  readonly shape = input<ShapeName | 'bar'>('circle');
  /** Size in px. Default 40 (mockups: 28, 32, 36, 40, 44, 48, 52, 56). */
  readonly size = input(40);
  /** Icon size in px. Default: 20 up to 40px, 22 up to 46px, then 24. */
  readonly iconSize = input<number | undefined>(undefined);
  /** Tone. Default `secondary`. Ignored when `color` is set. */
  readonly tone = input<ListIconTone>('secondary');
  /** Strong background with white icon. */
  readonly filled = input(false, { transform: booleanAttribute });
  /** Custom accent colour (category colours): 20% background, full-colour icon. */
  readonly color = input<string | undefined>(undefined);
  /** Filled icon glyph. */
  readonly iconFilled = input(false, { transform: booleanAttribute });

  protected readonly resolvedIconSize = computed(() => {
    const explicit = this.iconSize();
    if (explicit) return explicit;
    const s = this.size();
    return s <= 24 ? 14 : s <= 40 ? 20 : s <= 46 ? 22 : 24;
  });

  protected readonly colors = computed(() => {
    const custom = this.color();
    if (custom) return this.filled() ? { bg: custom, fg: 'var(--mu-on-primary)' } : { bg: soften(custom, 20), fg: custom };
    const tone = this.tone();
    if (tone === 'glass') return { bg: soften('var(--mu-surface-container-lowest)', 60), fg: 'currentColor' };
    if (tone === 'lowest') return { bg: 'var(--mu-surface-container-lowest)', fg: 'var(--mu-on-surface-variant)' };
    const t = MU_TONES[tone];
    if (this.filled()) return { bg: t.strong, fg: t.onStrong };
    return { bg: t.container, fg: tone === 'secondary' || tone === 'inverse' ? t.onContainer : t.strong };
  });
}
