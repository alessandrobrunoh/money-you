import { ChangeDetectionStrategy, Component, booleanAttribute, computed, inject, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { ScrollDirection } from './scroll-direction';

export type FabTone = 'primary' | 'secondary' | 'tertiary' | 'surface' | 'filled';
export type FabFloat = 'none' | 'above-nav' | 'bottom';
/** What a floating FAB does while the page scrolls down: shrink to its icon, slide away, or nothing. */
export type FabScroll = 'auto' | 'collapse' | 'hide' | 'none';

/**
 * M3 floating action button, applied as an attribute on a native `<button>` or `<a>`.
 * The attribute value is the tone (empty = `primary`, i.e. primary-container as in every mockup).
 *
 * Set `label` for the extended FAB ("+ Nuovo piano"); `collapsed` hides the label with a spring.
 * `float="above-nav"` pins it at the bottom-end of the app frame, 16px above the bottom navigation bar;
 * `float="bottom"` pins it 16px from the bottom on screens without the bar.
 *
 * Floating FABs never hide content for good:
 * - `mu-page` reserves 96px at its bottom whenever a floating FAB is on screen, so the last row is reachable;
 * - while the page scrolls down they get out of the way (`scrollMode`): `auto` (default) collapses an extended FAB to
 *   its icon and slides an icon-only FAB away; both come back on scroll up, near the top and at the end of the page.
 *
 * Accessible name: the `label`, or `aria-label` for an icon-only FAB (kept as is, also while collapsed).
 * One FAB per screen, and only when no visible row or button already does the same thing.
 *
 * @example
 * <button mu-fab icon="add" label="Nuovo piano" float="above-nav" (click)="create()"></button>
 * <a mu-fab icon="add" aria-label="Nuova posizione" float="above-nav" routerLink="/positions/new"></a>
 * <button mu-fab icon="alarm" label="Nuova sveglia" float="bottom" scrollMode="hide"></button>
 * <button mu-fab="tertiary" size="s" icon="edit" aria-label="Modifica"></button>
 */
@Component({
  selector: 'button[mu-fab], a[mu-fab]',
  imports: [Icon],
  template: `
    <mu-icon [name]="icon()" [size]="size() === 'l' ? 36 : 24" />
    @if (label(); as text) {
      <span class="label">{{ text }}</span>
    }
  `,
  styleUrl: './fab.scss',
  host: {
    '[class]': '"mu-fab mu-fab--" + tone() + " mu-fab--" + size() + " mu-fab--float-" + float()',
    '[class.mu-fab--floating]': 'float() !== "none"',
    '[class.mu-fab--extended]': '!!label()',
    '[class.mu-fab--collapsed]': 'isCollapsed()',
    '[class.mu-fab--hidden]': 'isHidden()',
    '[attr.aria-label]': 'ariaLabel() || (isCollapsed() ? label() : null) || null',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Fab {
  private readonly scrollDown = inject(ScrollDirection).down;

  /** Colour tone through the attribute value: `mu-fab="secondary"`. */
  readonly tone = input<FabTone, FabTone | ''>('primary', { alias: 'mu-fab', transform: (v) => v || 'primary' });
  /** Material Symbols icon name. */
  readonly icon = input.required<string>();
  /** Text of the extended FAB. Without it, set `aria-label` on the element. */
  readonly label = input<string>();
  /** Accessible name (the element's `aria-label`); required for an icon-only FAB. */
  readonly ariaLabel = input<string | undefined>(undefined, { alias: 'aria-label' });
  /** `s` 40 · `m` 56 (default) · `l` 96. */
  readonly size = input<'s' | 'm' | 'l'>('m');
  /** Floating behaviour (see class docs). */
  readonly float = input<FabFloat>('none');
  /** Behaviour of a floating FAB while the page scrolls down (see class docs). Default `auto`. */
  readonly scrollMode = input<FabScroll>('auto');
  /** Collapse an extended FAB to its icon. */
  readonly collapsed = input(false, { transform: booleanAttribute });

  private readonly onScroll = computed<Exclude<FabScroll, 'auto'>>(() => {
    const mode = this.scrollMode();
    if (this.float() === 'none') return 'none';
    if (mode !== 'auto') return mode;
    return this.label() ? 'collapse' : 'hide';
  });

  protected readonly isCollapsed = computed(
    () => !!this.label() && (this.collapsed() || (this.onScroll() === 'collapse' && this.scrollDown())),
  );
  protected readonly isHidden = computed(() => this.onScroll() === 'hide' && this.scrollDown());
}
