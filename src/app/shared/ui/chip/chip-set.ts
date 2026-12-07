import { ChangeDetectionStrategy, Component, ElementRef, booleanAttribute, inject, input, model } from '@angular/core';
import { Chip, ChipTone } from './chip';

/** One selectable chip of a `mu-chip-set`. */
export interface ChipOption<T = string> {
  value: T;
  label: string;
  /** Leading icon shown while unselected. */
  icon?: string;
  disabled?: boolean;
}

/**
 * Horizontal row of filter chips with managed selection. It scrolls horizontally when the
 * chips overflow (scrollbar hidden); `bleed` lets it run under the page gutters to the
 * screen edges like in the mockups (3.2, 3.3, 3.5, 7.7, 7.9).
 *
 * - single (default): `[(value)]` holds the selected value; arrows move and select
 *   (radio-group semantics). With `required` (default) the selected chip cannot be cleared.
 * - `multiple`: `[(values)]` holds the selected values; arrows only move focus.
 *
 * Without `options` it simply lays out projected chips (e.g. assist/suggestion chips).
 *
 * @example
 * <mu-chip-set label="Tipo di istituto" bleed [options]="kinds" [(value)]="kind" />
 * <mu-chip-set label="Filtri" multiple [options]="filters" [(values)]="active" />
 * <mu-chip-set label="Suggerimenti">
 *   <button mu-chip icon="stars">Sono troppo esposto?</button>
 *   <button mu-chip icon="stars">Riassunto del mese</button>
 * </mu-chip-set>
 */
@Component({
  selector: 'mu-chip-set',
  imports: [Chip],
  template: `
    <div
      class="row"
      [attr.role]="options() ? (multiple() ? 'group' : 'radiogroup') : 'group'"
      [attr.aria-label]="label() ?? null"
      (keydown)="onKeydown($event)"
    >
      @for (opt of options(); track opt.value; let i = $index) {
        <button
          type="button"
          mu-chip="filter"
          managed
          [tone]="tone()"
          [icon]="opt.icon"
          [selected]="isSelected(opt.value)"
          [disabled]="opt.disabled"
          [attr.role]="multiple() ? null : 'radio'"
          [attr.aria-checked]="multiple() ? null : isSelected(opt.value)"
          [attr.aria-pressed]="multiple() ? isSelected(opt.value) : null"
          [attr.tabindex]="tabIndexFor(opt.value, i)"
          (click)="toggle(opt.value)"
        >
          {{ opt.label }}
        </button>
      }
      <ng-content />
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .row {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scroll-snap-type: x proximity;
      scrollbar-width: none;
      /* room for the chips' 48px hit areas (32px chip + 8px each side) without changing the layout */
      padding: 8px 0;
      margin-block: -6px;
      > * {
        scroll-snap-align: start;
      }
      &::-webkit-scrollbar {
        display: none;
      }
    }
    :host(.wrap) .row {
      flex-wrap: wrap;
      overflow: visible;
    }
    :host(.bleed) .row {
      margin-inline: calc(-1 * var(--mu-page-gutter));
      padding-inline: var(--mu-page-gutter);
      scroll-padding-inline: var(--mu-page-gutter);
    }
  `,
  host: {
    '[class.bleed]': 'bleed()',
    '[class.wrap]': 'wrap()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChipSet<T = string> {
  /** Chips to render. Omit to project your own chips. */
  readonly options = input<readonly ChipOption<T>[]>();
  /**
   * Selected value (single mode). Typed as `T` so `[(value)]` binds to a plain
   * `signal<string>`; it is `null` only when nothing is selected (`required` false).
   */
  readonly value = model<T>(null as unknown as T);
  /** Selected values (`multiple` mode). */
  readonly values = model<readonly T[]>([]);
  /** Allow several selected chips. */
  readonly multiple = input(false, { transform: booleanAttribute });
  /** Single mode: prevent clearing the selected chip (default true). */
  readonly required = input(true, { transform: booleanAttribute });
  /** Accessible name of the group. */
  readonly label = input<string>();
  /** Unselected chip tone. */
  readonly tone = input<ChipTone>('outlined');
  /** Extend the scroll area under the page gutters. */
  readonly bleed = input(false, { transform: booleanAttribute });
  /** Wrap onto several lines instead of scrolling. */
  readonly wrap = input(false, { transform: booleanAttribute });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected isSelected(v: T): boolean {
    return this.multiple() ? this.values().includes(v) : this.value() === v;
  }

  protected tabIndexFor(v: T, index: number): number {
    if (this.multiple()) return index === 0 ? 0 : -1;
    const sel = this.value();
    const hasSel = this.options()?.some((o) => o.value === sel);
    return (hasSel ? sel === v : index === 0) ? 0 : -1;
  }

  protected toggle(v: T): void {
    if (this.multiple()) {
      const cur = this.values();
      this.values.set(cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
    } else if (this.value() === v) {
      if (!this.required()) this.value.set(null as unknown as T);
    } else {
      this.value.set(v);
    }
  }

  protected onKeydown(e: KeyboardEvent): void {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const chips = [...this.host.querySelectorAll<HTMLButtonElement>('.row > button:not(:disabled)')];
    const i = chips.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? chips.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + chips.length) % chips.length;
    const target = chips[next];
    if (!target) return;
    chips.forEach((c) => (c.tabIndex = c === target ? 0 : -1));
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (this.options() && !this.multiple()) target.click();
  }
}
