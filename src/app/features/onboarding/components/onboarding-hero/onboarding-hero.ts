import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Shape } from '../../../../shared/ui/shape/shape';
import type { HeroShape } from '../../data/onboarding-welcome.mock';

/**
 * 1.1 welcome illustration: a cluster of M3 Expressive shapes with icons, laid out on the
 * mockup's 390×280 canvas (centred, so it stays balanced up to 430px). Decorative only.
 *
 * @example <mu-onboarding-hero [shapes]="slide.shapes" />
 */
@Component({
  selector: 'mu-onboarding-hero',
  imports: [Icon, Shape],
  template: `
    <div class="canvas">
      @for (s of shapes(); track $index) {
        <mu-shape
          class="item"
          [shape]="s.shape"
          [size]="s.size"
          [color]="s.color"
          [contentColor]="s.contentColor ?? 'currentColor'"
          [spin]="!!s.spin"
          [style.left.px]="s.x"
          [style.top.px]="s.y"
          [style.--i]="$index"
        >
          @if (s.icon) {
            <mu-icon [name]="s.icon" [size]="s.iconSize ?? 40" />
          }
        </mu-shape>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      height: 280px;
      overflow: hidden;
    }
    .canvas {
      position: relative;
      width: 390px;
      height: 280px;
      margin: 0 auto;
    }
    .item {
      position: absolute;
      animation: pop var(--mu-dur-long) var(--mu-ease-spring) both;
      animation-delay: calc(var(--i) * 60ms);
    }
    @keyframes pop {
      from {
        transform: scale(0.6);
        opacity: 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .item {
        animation: none;
      }
    }
  `,
  host: { 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OnboardingHero {
  readonly shapes = input.required<readonly HeroShape[]>();
}
