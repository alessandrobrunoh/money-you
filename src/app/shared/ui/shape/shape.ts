import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { isPathShape, resolveShape, SHAPE_PATHS, shapeRadius, ShapeName } from './shape-paths';

/**
 * M3 Expressive shape container: draws a shape (cookie, flower, gem, burst, clover, cookie4,
 * circle, square, leaf, pill, arch) as background and centres the projected content on top.
 * Shape outlines are the real paths from the mockups (see `shape-paths.ts`).
 *
 * @example
 * <!-- 2.1 "94 aderenza" badge -->
 * <mu-shape shape="cookie" [size]="84" color="var(--mu-primary)" contentColor="var(--mu-on-primary)">
 *   <span class="mu-headline-s">94</span><span class="mu-label-s">aderenza</span>
 * </mu-shape>
 *
 * <!-- quick action icon -->
 * <mu-shape shape="gem" [size]="56"><mu-icon name="shield" /></mu-shape>
 */
@Component({
  selector: 'mu-shape',
  template: `
    @if (path(); as p) {
      <svg class="bg" [class.spin]="spin()" [attr.viewBox]="'0 0 ' + p.box + ' ' + p.box" aria-hidden="true">
        <path [attr.d]="p.d" />
      </svg>
    } @else {
      <span class="bg" [class.spin]="spin()" [style.border-radius]="radius()"></span>
    }
    <span class="content"><ng-content /></span>
  `,
  styles: `
    :host {
      position: relative;
      display: inline-flex;
      flex-shrink: 0;
      align-items: center;
      justify-content: center;
      width: var(--_size);
      height: var(--_size);
      color: var(--_fg);
      line-height: 1;
    }
    .bg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      fill: var(--_bg);
      background: var(--_bg);
      transition: transform var(--mu-dur-long) var(--mu-ease-spring);
    }
    svg.bg {
      background: none;
      overflow: visible;
    }
    .content {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
    }
    .spin {
      animation: spin 18s linear infinite;
    }
    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
  `,
  host: {
    '[style.--_size.px]': 'size()',
    '[style.--_bg]': 'color()',
    '[style.--_fg]': 'contentColor()',
    '[attr.data-shape]': 'resolved()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shape {
  /** Shape name as in the mockups' "Shape <name>" layers. Default `circle`. */
  readonly shape = input<ShapeName>('circle');
  /** Width and height in px. Default 40. */
  readonly size = input(40);
  /** Fill colour (CSS value / token). Default secondary-container. */
  readonly color = input('var(--mu-secondary-container)');
  /** Colour of the projected content (icons/text). Default on-secondary-container. */
  readonly contentColor = input('var(--mu-on-secondary-container)');
  /** Slowly rotate the background shape (content stays still). Honours reduced motion. */
  readonly spin = input(false, { transform: booleanAttribute });

  protected readonly resolved = computed(() => resolveShape(this.shape()));
  protected readonly path = computed(() => {
    const s = this.resolved();
    return isPathShape(s) ? SHAPE_PATHS[s] : null;
  });
  protected readonly radius = computed(() => {
    const s = this.resolved();
    return isPathShape(s) ? null : shapeRadius(s, this.size());
  });
}
