import { ChangeDetectionStrategy, Component, computed, effect, inject, model, output, signal, untracked } from '@angular/core';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { PinDots } from '../../../../shared/ui/pin-dots/pin-dots';
import { PinPad } from '../../../../shared/ui/pin-pad/pin-pad';
import { DeviceLock } from '../../../onboarding/data/device-lock';

type Step = 'current' | 'new' | 'confirm';

const TITLES: Record<Step, string> = {
  current: 'Inserisci il PIN attuale',
  new: 'Scegli un PIN di 6 cifre',
  confirm: 'Ripeti il nuovo PIN',
};

/**
 * 1.9 set or change the device PIN: the current PIN first (when one exists), then the new one twice. The PIN is
 * saved only on this device, as a salted hash (`DeviceLock`).
 *
 * @example <mu-pin-setup-sheet [(open)]="pinOpen" (saved)="onSaved()" />
 */
@Component({
  selector: 'mu-pin-setup-sheet',
  imports: [BottomSheet, PinDots, PinPad],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="title()">
      <p class="hint" [class.error]="wrong()" aria-live="polite">{{ hint() }}</p>
      <mu-pin-dots class="dots" [length]="6" [filled]="pin().length" [error]="wrong()" />
      <mu-pin-pad
        [(value)]="pin"
        (valueChange)="onInput($event)"
        [maxLength]="6"
        [disabled]="busy()"
        [showBiometric]="false"
        [captureKeyboard]="open()"
        (complete)="next($event)"
      />
    </mu-bottom-sheet>
  `,
  styles: `
    .hint {
      margin: 0;
      text-align: center;
      font-size: 14px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface-variant);
    }
    .hint.error {
      color: var(--mu-error);
    }
    .dots {
      align-self: center;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PinSetupSheet {
  private readonly lock = inject(DeviceLock);

  readonly open = model(false);
  readonly saved = output<void>();

  protected readonly step = signal<Step>('new');
  protected readonly pin = signal('');
  protected readonly wrong = signal(false);
  protected readonly busy = signal(false);
  protected readonly hint = signal('');
  private chosen = '';

  protected readonly title = computed(() => TITLES[this.step()]);

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.start());
    });
  }

  private start(): void {
    this.chosen = '';
    this.pin.set('');
    this.wrong.set(false);
    this.busy.set(false);
    this.step.set(this.lock.hasPin() ? 'current' : 'new');
    this.hint.set(this.lock.hasPin() ? 'Per cambiarlo serve quello attuale.' : 'Lo chiederemo quando riapri l\'app.');
  }

  protected onInput(value: string): void {
    if (value.length > 0 && this.wrong()) this.wrong.set(false);
  }

  protected async next(pin: string): Promise<void> {
    this.busy.set(true);
    switch (this.step()) {
      case 'current': {
        const result = await this.lock.check(pin);
        if (result.kind === 'ok') return this.goTo('new', 'Evita date di nascita e sequenze come 123456.');
        if (result.kind === 'erased') return this.open.set(false);
        return this.fail(result.kind === 'wait' ? `Troppi tentativi: riprova tra ${result.seconds} s` : 'PIN errato, riprova');
      }
      case 'new':
        if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
          return this.fail('Troppo facile da indovinare: scegline un altro.');
        }
        this.chosen = pin;
        return this.goTo('confirm', 'Inseriscilo di nuovo per conferma.');
      case 'confirm':
        if (pin !== this.chosen) {
          this.chosen = '';
          this.step.set('new');
          return this.fail('I due PIN non coincidono: ricomincia.');
        }
        try {
          await this.lock.setPin(pin);
        } catch {
          // WebCrypto is only available on HTTPS (or localhost).
          return this.fail('Su questa connessione non sicura il PIN non si può salvare.');
        }
        this.open.set(false);
        this.saved.emit();
    }
  }

  private goTo(step: Step, hint: string): void {
    this.step.set(step);
    this.hint.set(hint);
    this.pin.set('');
    this.busy.set(false);
  }

  private fail(message: string): void {
    this.wrong.set(true);
    this.hint.set(message);
    setTimeout(() => {
      this.pin.set('');
      this.busy.set(false);
    }, 600);
  }
}
