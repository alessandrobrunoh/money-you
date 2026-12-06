import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';
import { Icon } from '../icon/icon';

export type FabTone = 'primary' | 'secondary' | 'tertiary' | 'surface' | 'filled';
export type FabFloat = 'none' | 'above-nav' | 'bottom';

/**
 * M3 floating action button, applied as an attribute on a native `<button>` or `<a>`.
 * The attribute value is the tone (empty = `primary`, i.e. primary-container as in every mockup).
 *
 * Set `label` for the extended FAB ("+ Nuovo piano"); `collapsed` hides the label with a
 * spring (e.g. while scrolling). `float="above-nav"` pins it at the bottom-end of the app
 * frame, 16px above the bottom navigation bar; `float="bottom"` pins it 16px from the
 * bottom on screens without the bar. Floating FABs are `position: fixed`, so give the
 * page enough bottom padding (≈ 88px) for the last content to stay reachable.
 *
 * @example
 * <button mu-fab icon="add" label="Nuovo piano" float="above-nav" (click)="create()"></button>
 * <button mu-fab icon="add" aria-label="Aggiungi" float="above-nav"></button>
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
    '[class.mu-fab--extended]': '!!label()',
    '[class.mu-fab--collapsed]': 'collapsed()',
    '[attr.aria-label]': 'collapsed() ? label() : null',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Fab {
  /** Colour tone through the attribute value: `mu-fab="secondary"`. */
  readonly tone = input<FabTone, FabTone | ''>('primary', { alias: 'mu-fab', transform: (v) => v || 'primary' });
  /** Material Symbols icon name. */
  readonly icon = input.required<string>();
  /** Text of the extended FAB. Without it, set `aria-label` on the element. */
  readonly label = input<string>();
  /** `s` 40 · `m` 56 (default) · `l` 96. */
  readonly size = input<'s' | 'm' | 'l'>('m');
  /** Floating behaviour (see class docs). */
  readonly float = input<FabFloat>('none');
  /** Collapse an extended FAB to its icon. */
  readonly collapsed = input(false, { transform: booleanAttribute });
}
