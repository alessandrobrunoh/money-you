import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  booleanAttribute,
  computed,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';

/**
 * M3 Expressive slider (6.2 "Accantonamento mensile", 4.5 target sliders): 16px track
 * split by a 4px vertical handle with 4px gaps, 8px outer / 2px inner corners. While
 * dragging, the handle narrows and a value bubble shows `format(value)`.
 * Keyboard: arrows ±step, PageUp/PageDown ±10%, Home/End.
 *
 * `labels` renders a row of captions under the track (e.g. `['0 €', '250 €', '500 €']`).
 * `stops`: `'none'` (default, as in the mockups), `'end'` (dot at the end of the inactive
 * track) or `'steps'` (a dot for every step, when there are ≤ 20).
 *
 * @example
 * <mu-slider label="Accantonamento mensile" [min]="0" [max]="500" [step]="10"
 *   [format]="euro" [labels]="['0 €', '250 €', '500 €']" [(value)]="monthly" />
 * <mu-slider label="Cuscinetto" compact [max]="12" [(value)]="months" />
 */
@Component({
  selector: 'mu-slider',
  template: `
    <div
      #track
      class="track"
      [style.--p]="ratio()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="dragging.set(false)"
      (pointercancel)="dragging.set(false)"
    >
      <span class="active"></span>
      <span class="inactive"></span>
      @if (stops() !== 'none') {
        @for (s of stopPositions(); track s) {
          <span class="stop" [class.past]="s <= ratio()" [style.--s]="s"></span>
        }
      }
      <span
        #handle
        class="handle"
        role="slider"
        tabindex="0"
        [attr.aria-label]="label() ?? null"
        [attr.aria-labelledby]="labelledby() ?? null"
        [attr.aria-valuemin]="min()"
        [attr.aria-valuemax]="max()"
        [attr.aria-valuenow]="value()"
        [attr.aria-valuetext]="valueText()"
        [attr.aria-disabled]="disabled() || null"
        (keydown)="onKeydown($event)"
      >
        <span class="bubble" aria-hidden="true">{{ valueText() }}</span>
      </span>
    </div>
    @if (labels().length) {
      <div class="labels" aria-hidden="true">
        @for (l of labels(); track $index) {
          <span>{{ l }}</span>
        }
      </div>
    }
  `,
  styleUrl: './slider.scss',
  host: {
    '[class.dragging]': 'dragging()',
    '[class.compact]': 'compact()',
    '[class.disabled]': 'disabled()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Slider {
  /** Current value (two-way bindable). */
  readonly value = model(0);
  readonly min = input(0);
  readonly max = input(100);
  readonly step = input(1);
  /** Accessible name. */
  readonly label = input<string>();
  /** Id of the element that labels the slider. */
  readonly labelledby = input<string>();
  /** Formats the value for the bubble and `aria-valuetext`. */
  readonly format = input<(value: number) => string>((v) => String(v));
  /** Captions under the track, spread evenly. */
  readonly labels = input<readonly string[]>([]);
  /** Stop indicators. */
  readonly stops = input<'none' | 'end' | 'steps'>('none');
  /** 32px handle instead of 40px (dense lists, 4.5). */
  readonly compact = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });

  protected readonly dragging = signal(false);
  protected readonly ratio = computed(() => {
    const span = this.max() - this.min();
    return span > 0 ? Math.min(1, Math.max(0, (this.value() - this.min()) / span)) : 0;
  });
  protected readonly valueText = computed(() => this.format()(this.value()));
  protected readonly stopPositions = computed(() => {
    if (this.stops() === 'end') return [1];
    const count = Math.round((this.max() - this.min()) / this.step());
    if (count > 20 || count < 1) return [1];
    return Array.from({ length: count + 1 }, (_, i) => i / count);
  });

  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');
  private readonly handle = viewChild.required<ElementRef<HTMLElement>>('handle');

  protected onPointerDown(e: PointerEvent): void {
    if (this.disabled() || e.button !== 0) return;
    e.preventDefault();
    this.track().nativeElement.setPointerCapture(e.pointerId);
    // focus for keyboard follow-up, without the keyboard focus ring
    this.handle().nativeElement.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    this.dragging.set(true);
    this.setFromPointer(e);
  }

  protected onPointerMove(e: PointerEvent): void {
    if (this.dragging()) this.setFromPointer(e);
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (this.disabled()) return;
    const big = Math.max(this.step(), (this.max() - this.min()) / 10);
    const deltas: Record<string, number> = {
      ArrowRight: this.step(),
      ArrowUp: this.step(),
      ArrowLeft: -this.step(),
      ArrowDown: -this.step(),
      PageUp: big,
      PageDown: -big,
    };
    let next: number | undefined;
    if (e.key in deltas) next = this.value() + deltas[e.key]!;
    else if (e.key === 'Home') next = this.min();
    else if (e.key === 'End') next = this.max();
    if (next === undefined) return;
    e.preventDefault();
    this.commit(next);
  }

  private setFromPointer(e: PointerEvent): void {
    const rect = this.track().nativeElement.getBoundingClientRect();
    const r = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    this.commit(this.min() + r * (this.max() - this.min()));
  }

  private commit(raw: number): void {
    const step = this.step();
    const snapped = Math.round((raw - this.min()) / step) * step + this.min();
    const decimals = (String(step).split('.')[1] ?? '').length;
    const v = Number(Math.min(this.max(), Math.max(this.min(), snapped)).toFixed(decimals));
    if (v !== this.value()) this.value.set(v);
  }
}
