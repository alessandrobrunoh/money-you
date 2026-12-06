import { ChangeDetectionStrategy, Component, ElementRef, inject, input, model } from '@angular/core';
import { Icon } from '../icon/icon';

/** One choice of a `mu-icon-picker`. */
export interface IconPickerOption<T = string> {
  value: T;
  /** Material Symbols icon name. */
  icon: string;
  /** Accessible name. */
  label: string;
}

/** Expressive shapes cycled through the options (52px, from the 6.2 mockup). */
const SHAPES = ['flower', 'square', 'cookie', 'gem', 'circle', 'leaf'] as const;

/**
 * Row of 52px expressive-shape icon choices (6.2 "Icona"). Each option keeps its own
 * shape (flower, square, 9-sided cookie, gem, circle, leaf — cycled); the selected one
 * turns primary with a white icon and pops with a spring. Radio-group semantics with
 * arrows / Home / End.
 *
 * @example
 * <mu-icon-picker label="Icona" [options]="goalIcons" [(value)]="icon" />
 */
@Component({
  selector: 'mu-icon-picker',
  imports: [Icon],
  template: `
    @for (opt of options(); track opt.value; let i = $index) {
      <button
        type="button"
        role="radio"
        class="opt"
        [class.selected]="opt.value === value()"
        [attr.aria-checked]="opt.value === value()"
        [attr.aria-label]="opt.label"
        [attr.tabindex]="tabIndexFor(opt.value, i)"
        (click)="value.set(opt.value)"
      >
        <span [class]="'shape shape-' + shapeOf(i)"><mu-icon [name]="opt.icon" [size]="24" /></span>
      </button>
    }
  `,
  styleUrl: './icon-picker.scss',
  host: {
    role: 'radiogroup',
    '[attr.aria-label]': 'label() ?? null',
    '(keydown)': 'onKeydown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IconPicker<T = string> {
  readonly options = input.required<readonly IconPickerOption<T>[]>();
  /** Selected value (two-way bindable). */
  readonly value = model<T>(null as unknown as T);
  /** Accessible name. */
  readonly label = input<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected shapeOf(i: number): string {
    return SHAPES[i % SHAPES.length]!;
  }

  protected tabIndexFor(v: T, i: number): number {
    const hasSel = this.options().some((o) => o.value === this.value());
    return (hasSel ? v === this.value() : i === 0) ? 0 : -1;
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const opts = [...this.host.querySelectorAll<HTMLButtonElement>('.opt')];
    const i = opts.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1 : (i + step + opts.length) % opts.length;
    opts[next]?.focus();
    opts[next]?.click();
  }
}
