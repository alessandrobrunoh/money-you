import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Shape } from '../shape/shape';
import { ShapeName } from '../shape/shape-paths';
import { MU_TONES, MuTone } from '../tone/tone';

/**
 * Initials avatar drawn on an expressive shape (people, accounts, platforms, instruments).
 *
 * Colours: `tone` picks the soft container (`secondary` → #E8DEF8 / #1D192B); `filled` uses the
 * strong colour (`primary` filled → #6750A4 / white). `color` / `contentColor` override both for
 * one-off colours (e.g. category colours `var(--mu-primary-fixed-dim)`).
 *
 * @example
 * <mu-avatar initials="P" shape="cookie" tone="primary" filled />           <!-- 40px -->
 * <mu-avatar initials="PM" shape="square" />                                <!-- secondary container -->
 * <mu-avatar initials="E" shape="flower" tone="tertiary" [size]="40" />
 * <mu-avatar initials="P" shape="cookie" [size]="104" tone="primary" filled label="Papà" />
 * <mu-avatar initials="R" shape="square" tone="inverse" [size]="52" />
 */
@Component({
  selector: 'mu-avatar',
  imports: [Shape],
  template: `
    <mu-shape [shape]="shape()" [size]="size()" [color]="bg()" [contentColor]="fg()">
      <span class="initials" [style.font-size.px]="font().size" [style.font-weight]="font().weight">
        {{ initials() }}<ng-content />
      </span>
    </mu-shape>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex-shrink: 0;
    }
    .initials {
      line-height: 1;
      letter-spacing: 0.1px;
      white-space: nowrap;
    }
  `,
  host: {
    role: 'img',
    '[attr.aria-label]': 'label() || initials()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Avatar {
  /** 1–3 letters (or project custom content, e.g. "₿"). */
  readonly initials = input('');
  /** Accessible name (full name). Defaults to the initials. */
  readonly label = input('');
  /** Size in px. Mockups: 32, 36, 40 (default), 44, 52, 56, 80, 96, 104. */
  readonly size = input(40);
  /** Shape (mockup names). Default `circle`. */
  readonly shape = input<ShapeName>('circle');
  /** Colour tone. Default `secondary`. */
  readonly tone = input<MuTone>('secondary');
  /** Use the strong tone colour as background (white initials). */
  readonly filled = input(false, { transform: booleanAttribute });
  /** Background override (CSS colour / token). */
  readonly color = input<string | undefined>(undefined);
  /** Initials colour override. */
  readonly contentColor = input<string | undefined>(undefined);
  /** Font size override in px (default derived from size: 40 → 14, 52 → 22, 104 → 44). */
  readonly fontSize = input<number | undefined>(undefined);

  protected readonly bg = computed(() => {
    const t = MU_TONES[this.tone()];
    return this.color() ?? (this.filled() ? t.strong : t.container);
  });
  protected readonly fg = computed(() => {
    const t = MU_TONES[this.tone()];
    return this.contentColor() ?? (this.filled() ? t.onStrong : t.onContainer);
  });
  protected readonly font = computed(() => {
    const s = this.size();
    const auto = s <= 28 ? 11 : s <= 34 ? 12 : s <= 46 ? 14 : s <= 60 ? 22 : s <= 88 ? 28 : Math.round(s * 0.42);
    return { size: this.fontSize() ?? auto, weight: s <= 46 || (s > 60 && s <= 88) ? 600 : 500 };
  });
}
