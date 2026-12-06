import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  booleanAttribute,
  computed,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';

/**
 * One-time-code input (1.5 "Secondo fattore"): N boxes (default 6) sharing the width.
 * Filled boxes are primary-container with a bold digit; the active box morphs into a
 * white pill with a 2px primary outline and a blinking caret.
 *
 * A single transparent native input sits on top of the boxes, so typing, auto-advance,
 * Backspace, paste of a whole code and SMS autofill (`autocomplete="one-time-code"`) all
 * work natively. Non-digits are dropped. `complete` fires once all boxes are filled.
 *
 * @example
 * <mu-code-input label="Codice dell'app authenticator" [(value)]="code" (complete)="verify($event)" />
 * <mu-code-input [length]="4" masked [error]="wrong()" [(value)]="pin" />
 */
@Component({
  selector: 'mu-code-input',
  template: `
    <div class="boxes" aria-hidden="true">
      @for (i of slots(); track i) {
        <span
          class="box"
          [class.filled]="i < value().length"
          [class.active]="focused() && i === activeIndex()"
        >
          @if (i < value().length) {
            <span class="digit">{{ masked() ? '•' : value()[i] }}</span>
          } @else if (focused() && i === activeIndex()) {
            <span class="caret"></span>
          }
        </span>
      }
    </div>
    <input
      #control
      class="native"
      type="text"
      inputmode="numeric"
      autocomplete="one-time-code"
      pattern="[0-9]*"
      [attr.maxlength]="length()"
      [attr.aria-label]="(label() ?? 'Codice') + ', ' + length() + ' cifre'"
      [attr.aria-invalid]="error() || null"
      [value]="value()"
      [disabled]="disabled()"
      (input)="onInput($event)"
      (focus)="onFocus()"
      (blur)="focused.set(false)"
      (keydown)="keepCaretAtEnd()"
      (click)="keepCaretAtEnd()"
    />
  `,
  styleUrl: './code-input.scss',
  host: {
    '[class.error]': 'error()',
    '[class.disabled]': 'disabled()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CodeInput {
  /** Digits typed so far (two-way bindable). */
  readonly value = model('');
  /** Number of digits. */
  readonly length = input(6);
  /** Accessible name. */
  readonly label = input<string>();
  /** Show dots instead of digits. */
  readonly masked = input(false, { transform: booleanAttribute });
  /** Error state (error colours + shake). */
  readonly error = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Emits the full code when the last digit is entered. */
  readonly complete = output<string>();

  protected readonly focused = signal(false);
  protected readonly slots = computed(() => Array.from({ length: this.length() }, (_, i) => i));
  protected readonly activeIndex = computed(() => Math.min(this.value().length, this.length() - 1));
  private readonly control = viewChild.required<ElementRef<HTMLInputElement>>('control');

  /** Focuses the input (e.g. on screen enter). */
  focus(): void {
    this.control().nativeElement.focus();
  }

  /** Clears the code and refocuses. */
  reset(): void {
    this.value.set('');
    this.control().nativeElement.value = '';
    this.focus();
  }

  protected onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    const digits = el.value.replace(/\D/g, '').slice(0, this.length());
    el.value = digits;
    this.value.set(digits);
    if (digits.length === this.length()) this.complete.emit(digits);
  }

  protected onFocus(): void {
    this.focused.set(true);
    this.keepCaretAtEnd();
  }

  protected keepCaretAtEnd(): void {
    const el = this.control().nativeElement;
    requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
  }
}
