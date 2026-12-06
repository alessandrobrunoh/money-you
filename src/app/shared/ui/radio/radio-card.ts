import { ChangeDetectionStrategy, Component, DestroyRef, booleanAttribute, computed, inject, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { RadioGroup } from './radio-group';

/**
 * Selectable option card for `mu-radio-group` (must be a child of one). Its look follows
 * the group's `appearance`:
 *
 * - `cards` / `connected` / `plain` — row: optional `[leading]` slot (expressive shape,
 *   avatar…), headline + description, trailing radio glyph.
 * - `tiles` — vertical tile: `icon` top-left, check_circle top-right when selected,
 *   headline + description.
 *
 * Extra projected content is appended under the description.
 *
 * @example
 * <mu-radio-group label="Ruolo" appearance="tiles" [(value)]="role">
 *   <mu-radio-card option="owner" icon="handshake" headline="Co-titolare" description="Stessi poteri, quote condivise" />
 *   <mu-radio-card option="deposit" icon="add_card" headline="Può versare" description="Aggiunge soldi, non preleva" />
 * </mu-radio-group>
 *
 * <mu-radio-group label="Per chi è questo conto?" appearance="connected" [(value)]="kind">
 *   <mu-radio-card option="me" headline="Solo per me" description="Il tuo patrimonio personale">
 *     <mu-icon leading name="person" />
 *   </mu-radio-card>
 * </mu-radio-group>
 */
@Component({
  selector: 'mu-radio-card',
  imports: [Icon],
  template: `
    <button
      type="button"
      role="radio"
      class="card"
      [class.selected]="selected()"
      [attr.aria-checked]="selected()"
      [attr.tabindex]="group.tabIndexFor(option())"
      [disabled]="disabled()"
      (click)="group.select(option())"
    >
      @if (tile()) {
        <span class="top">
          @if (icon(); as name) {
            <mu-icon class="icon" [name]="name" [size]="24" />
          }
          <span class="check" [class.on]="selected()"><mu-icon name="check_circle" [size]="20" /></span>
        </span>
      } @else {
        <ng-content select="[leading]" />
      }
      <span class="text">
        <span class="headline">{{ headline() }}</span>
        @if (description(); as d) {
          <span class="desc">{{ d }}</span>
        }
        <ng-content />
      </span>
      @if (!tile()) {
        <mu-icon class="radio" [name]="selected() ? 'radio_button_checked' : 'radio_button_unchecked'" [size]="24" />
      }
    </button>
  `,
  styleUrl: './radio-card.scss',
  host: {
    '[class]': '"mu-rcard--" + group.appearance()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RadioCard<T = string> {
  /** Value this card represents. */
  readonly option = input.required<T>();
  /** Main text. */
  readonly headline = input.required<string>();
  /** Secondary text. */
  readonly description = input<string>();
  /** Icon of the `tiles` appearance. */
  readonly icon = input<string>();
  readonly disabled = input(false, { transform: booleanAttribute });

  protected readonly group = inject<RadioGroup<T>>(RadioGroup);
  protected readonly selected = computed(() => this.group.value() === this.option());
  protected readonly tile = computed(() => this.group.appearance() === 'tiles');

  constructor() {
    let registered: T;
    queueMicrotask(() => this.group.register((registered = this.option())));
    inject(DestroyRef).onDestroy(() => this.group.unregister(registered));
  }
}
