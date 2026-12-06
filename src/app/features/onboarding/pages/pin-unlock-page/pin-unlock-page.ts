import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Button } from '../../../../shared/ui/button/button';
import { PinDots } from '../../../../shared/ui/pin-dots/pin-dots';
import { PinPad } from '../../../../shared/ui/pin-pad/pin-pad';
import { AuthSession } from '../../data/auth-session';

/**
 * 1.7 Sblocco PIN — unlock the selected profile. Any 6-digit PIN opens Home (mock),
 * except "000000", which demos the wrong-PIN shake. The fingerprint key unlocks directly.
 */
@Component({
  selector: 'mu-pin-unlock-page',
  imports: [RouterLink, Avatar, Button, PinDots, PinPad],
  templateUrl: './pin-unlock-page.html',
  styleUrl: './pin-unlock-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PinUnlockPage {
  private readonly router = inject(Router);
  protected readonly session = inject(AuthSession);

  protected readonly pin = signal('');
  protected readonly wrong = signal(false);
  protected readonly busy = signal(false);

  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected submit(pin: string): void {
    this.busy.set(true);
    if (this.session.verify(pin)) {
      // Let the last dot land before leaving.
      this.timer = setTimeout(() => void this.router.navigateByUrl('/home'), 220);
      return;
    }
    this.wrong.set(true);
    this.timer = setTimeout(() => {
      this.pin.set('');
      this.busy.set(false);
    }, 600);
  }

  protected onInput(value: string): void {
    if (value.length > 0 && this.wrong()) this.wrong.set(false);
  }

  protected biometric(): void {
    this.busy.set(true);
    this.pin.set('••••••');
    this.timer = setTimeout(() => void this.router.navigateByUrl('/home'), 260);
  }
}
