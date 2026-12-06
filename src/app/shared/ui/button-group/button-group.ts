import { ChangeDetectionStrategy, Component, ElementRef, booleanAttribute, inject, input, model } from '@angular/core';
import { Icon } from '../icon/icon';

/** One segment of a `mu-button-group`. */
export interface ButtonGroupOption<T = string> {
  value: T;
  label: string;
  /** Icon shown before the label (replaced by the check while selected, if `check`). */
  icon?: string;
  disabled?: boolean;
}

/**
 * M3 Expressive connected button group used as a single-choice selector
 * (1.9 "Subito / 30 s / 2 min / 5 min", 2.3 "1M 6M 1A Tutto", 3.6 "Acquisto / Vendita…",
 * 7.3 "Giorno / Settimana / Mese", 8.5 "Mai / 30 giorni / Fine anno fiscale").
 *
 * Segments share the width with a 2px gap; outer corners are fully round, inner corners
 * 8px. The selected segment becomes a fully-rounded primary pill (optionally with a check)
 * and a pressed segment briefly widens (expressive spring). Keyboard: arrows / Home / End
 * move and select (radio-group semantics).
 *
 * @example
 * <mu-button-group label="Blocca l'app dopo" [options]="lockOptions" [(value)]="lockAfter" />
 * <mu-button-group label="Periodo" size="s" [check]="false" [options]="ranges" [(value)]="range" />
 * <mu-button-group tone="glass" [options]="modes" [(value)]="mode" />   <!-- on tinted cards -->
 */
@Component({
  selector: 'mu-button-group',
  imports: [Icon],
  template: `
    @for (opt of options(); track opt.value; let i = $index, first = $first, last = $last) {
      <button
        type="button"
        role="radio"
        class="seg"
        [class.first]="first"
        [class.last]="last"
        [class.selected]="opt.value === value()"
        [attr.aria-checked]="opt.value === value()"
        [attr.tabindex]="tabIndexFor(opt.value, i)"
        [disabled]="opt.disabled"
        (click)="value.set(opt.value)"
      >
        @if (check()) {
          <span class="check" [class.on]="opt.value === value()"><mu-icon name="check" [size]="18" /></span>
        }
        @if (opt.icon && !(check() && opt.value === value())) {
          <mu-icon [name]="opt.icon" [size]="18" />
        }
        <span class="label">{{ opt.label }}</span>
      </button>
    }
  `,
  styleUrl: './button-group.scss',
  host: {
    role: 'radiogroup',
    '[attr.aria-label]': 'label() ?? null',
    '[class]': '"mu-bgroup mu-bgroup--" + size() + " mu-bgroup--" + tone()',
    '(keydown)': 'onKeydown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ButtonGroup<T = string> {
  /** Segments. */
  readonly options = input.required<readonly ButtonGroupOption<T>[]>();
  /** Selected value (two-way bindable). */
  readonly value = model<T>(null as unknown as T);
  /** Accessible name of the group. */
  readonly label = input<string>();
  /** Height: `s` 36 · `m` 40 · `l` 44 (default). */
  readonly size = input<'s' | 'm' | 'l'>('l');
  /** Show a check icon in the selected segment (off for compact time ranges). */
  readonly check = input(true, { transform: booleanAttribute });
  /** Unselected segments: `tonal` (secondary-container) or `glass` (60% white, on tinted cards). */
  readonly tone = input<'tonal' | 'glass'>('tonal');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected tabIndexFor(v: T, index: number): number {
    const hasSel = this.options().some((o) => o.value === this.value());
    return (hasSel ? v === this.value() : index === 0) ? 0 : -1;
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const segs = [...this.host.querySelectorAll<HTMLButtonElement>('.seg:not(:disabled)')];
    const i = segs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? segs.length - 1 : (i + step + segs.length) % segs.length;
    segs[next]?.focus();
    segs[next]?.click();
  }
}
