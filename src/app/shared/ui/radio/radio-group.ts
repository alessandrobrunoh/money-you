import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, model, signal } from '@angular/core';

export type RadioGroupAppearance = 'plain' | 'cards' | 'connected' | 'tiles';

/**
 * Single-choice group that coordinates `mu-radio` and `mu-radio-card` children
 * (`role="radiogroup"`, roving tabindex, arrows / Home / End move and select).
 *
 * `appearance` lays out and styles `mu-radio-card` children:
 * - `cards` — separate cards, 12px apart; selected = primary-container + 2px primary
 *   outline + rounder corners (1.10 "Dove gira il modello").
 * - `connected` — grouped list, 4px apart, 24px outer / 6px inner corners (8.3 "Per chi è questo conto?").
 * - `tiles` — 2-column grid of tiles; selected = primary fill + check (8.5 "Ruolo").
 * - `plain` (default) — vertical stack with no extra styling, for `mu-radio` rows.
 *
 * @example
 * <mu-radio-group label="Dove gira il modello" appearance="cards" [(value)]="model">
 *   <mu-radio-card option="device" headline="Sul dispositivo" description="Più lento, nessun dato esce dal telefono" />
 *   <mu-radio-card option="cloud" headline="Cloud anonimizzato" description="Invia solo % e nomi asset" />
 * </mu-radio-group>
 */
@Component({
  selector: 'mu-radio-group',
  template: `<ng-content />`,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    :host(.cards) {
      gap: 12px;
    }
    :host(.tiles) {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
  `,
  host: {
    role: 'radiogroup',
    '[attr.aria-label]': 'label() ?? null',
    '[class]': 'appearance()',
    '(keydown)': 'onKeydown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RadioGroup<T = string> {
  /** Selected option value (two-way bindable). */
  readonly value = model<T>(null as unknown as T);
  /** Accessible name. */
  readonly label = input<string>();
  /** Layout / look of `mu-radio-card` children. */
  readonly appearance = input<RadioGroupAppearance>('plain');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly registered = signal<readonly T[]>([]);
  private readonly hasSelection = computed(() => this.registered().includes(this.value()));

  /** @internal children register their option to compute the roving tab stop. */
  register(option: T): void {
    this.registered.update((list) => [...list, option]);
  }

  /** @internal */
  unregister(option: T): void {
    this.registered.update((list) => list.filter((o) => o !== option));
  }

  /** @internal tabindex for a child option. */
  tabIndexFor(option: T): number {
    if (this.hasSelection()) return option === this.value() ? 0 : -1;
    return this.registered()[0] === option ? 0 : -1;
  }

  /** @internal */
  select(option: T): void {
    this.value.set(option);
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const radios = [...this.host.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')];
    const i = radios.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? radios.length - 1 : (i + step + radios.length) % radios.length;
    radios[next]?.focus();
    radios[next]?.click();
  }
}
