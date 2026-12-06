import { ChangeDetectionStrategy, Component, booleanAttribute, input, model, output } from '@angular/core';
import { Icon } from '../icon/icon';

/**
 * Numeric keypad of the PIN unlock screen (1.7): 72px tonal pill keys (28px digits) in a
 * 3-column grid with 12px gaps, a fingerprint key bottom-left and backspace bottom-right.
 * Keys morph to a squarer shape while pressed.
 *
 * Bind `[(value)]` and `maxLength`; `complete` fires when the PIN reaches `maxLength`.
 * With `captureKeyboard`, physical digit / Backspace keys also work (desktop).
 * Pair it with `mu-pin-dots` to show progress.
 *
 * @example
 * <mu-pin-dots [length]="6" [filled]="pin().length" [error]="wrong()" />
 * <mu-pin-pad [(value)]="pin" [maxLength]="6" captureKeyboard
 *   (complete)="unlock($event)" (biometric)="useFingerprint()" />
 */
@Component({
  selector: 'mu-pin-pad',
  imports: [Icon],
  template: `
    @for (d of digits; track d) {
      <button type="button" class="key digit" [disabled]="disabled()" (click)="press(d)">{{ d }}</button>
    }
    @if (showBiometric()) {
      <button type="button" class="key flat bio" aria-label="Sblocca con impronta" [disabled]="disabled()" (click)="biometric.emit()">
        <mu-icon name="fingerprint" [size]="32" />
      </button>
    } @else {
      <span></span>
    }
    <button type="button" class="key digit" [disabled]="disabled()" (click)="press('0')">0</button>
    <button type="button" class="key flat back" aria-label="Cancella" [disabled]="disabled()" (click)="backspace()">
      <mu-icon name="backspace" [size]="28" />
    </button>
  `,
  styleUrl: './pin-pad.scss',
  host: {
    role: 'group',
    '[attr.aria-label]': 'label()',
    '(document:keydown)': 'onKey($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PinPad {
  /** Entered digits (two-way bindable). */
  readonly value = model('');
  /** PIN length; further digits are ignored. */
  readonly maxLength = input(6);
  /** Show the fingerprint key. */
  readonly showBiometric = input(true, { transform: booleanAttribute });
  /** Also accept physical keyboard digits / Backspace. */
  readonly captureKeyboard = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Accessible name of the keypad. */
  readonly label = input('Tastierino PIN');

  /** Emits the PIN when it reaches `maxLength`. */
  readonly complete = output<string>();
  /** Fingerprint key pressed. */
  readonly biometric = output<void>();

  protected readonly digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  protected press(d: string): void {
    const v = this.value();
    if (v.length >= this.maxLength()) return;
    const next = v + d;
    this.value.set(next);
    if (next.length === this.maxLength()) this.complete.emit(next);
  }

  protected backspace(): void {
    this.value.update((v) => v.slice(0, -1));
  }

  protected onKey(e: KeyboardEvent): void {
    if (!this.captureKeyboard() || this.disabled() || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (/^[0-9]$/.test(e.key)) this.press(e.key);
    else if (e.key === 'Backspace') this.backspace();
  }
}
