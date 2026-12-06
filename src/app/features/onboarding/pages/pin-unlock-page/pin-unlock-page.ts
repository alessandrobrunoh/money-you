import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Button } from '../../../../shared/ui/button/button';
import { PinDots } from '../../../../shared/ui/pin-dots/pin-dots';
import { PinPad } from '../../../../shared/ui/pin-pad/pin-pad';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { DeviceLock } from '../../data/device-lock';
import { DeviceProfiles } from '../../data/device-profiles';

const TONES: readonly MuTone[] = ['primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'neutral'];

/**
 * 1.7 Sblocco PIN — the device lock (D8): shown when the app is reopened with a saved session, or resumed after
 * the auto-lock delay, and a PIN is set on this device (1.9). The PIN is checked locally against its salted hash
 * (`DeviceLock`); wrong attempts slow down and, if enabled, wipe the session after 10. "Hai dimenticato il PIN?"
 * forgets it and signs out, so the password is needed again. No biometrics: there is no WebAuthn on the backend.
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
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly lock = inject(DeviceLock);
  private readonly profiles = inject(DeviceProfiles);

  protected readonly person = computed(() => {
    const p = this.session.me()?.person;
    return {
      name: p?.displayName ?? '',
      initials: p?.initials ?? '',
      tone: TONES.includes(p?.color as MuTone) ? (p?.color as MuTone) : 'primary',
    };
  });

  protected readonly pin = signal('');
  protected readonly wrong = signal(false);
  protected readonly busy = signal(false);
  protected readonly hint = signal('Inserisci il PIN per sbloccare');

  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly returnUrl = (() => {
    const url = this.route.snapshot.queryParamMap.get('returnUrl');
    return url?.startsWith('/') && !url.startsWith('/unlock') ? url : '/home';
  })();

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
    // Nothing to unlock: no PIN on this device for this person.
    if (!this.lock.hasPin()) {
      this.session.unlock();
      void this.router.navigateByUrl(this.returnUrl, { replaceUrl: true });
    }
  }

  protected async submit(pin: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    const result = await this.lock.check(pin);
    switch (result.kind) {
      case 'ok':
        this.session.unlock();
        this.profiles.remember(this.session.me());
        // Let the last dot land before leaving.
        this.timer = setTimeout(() => void this.router.navigateByUrl(this.returnUrl, { replaceUrl: true }), 220);
        return;
      case 'erased':
        return;
      case 'wait':
        this.fail(`Troppi tentativi: riprova tra ${result.seconds} s`);
        return;
      case 'wrong':
        this.fail(
          result.remaining !== null && result.remaining <= 5
            ? `PIN errato: ${result.remaining} ${result.remaining === 1 ? 'tentativo rimasto' : 'tentativi rimasti'}`
            : 'PIN errato, riprova',
        );
    }
  }

  private fail(message: string): void {
    this.wrong.set(true);
    this.hint.set(message);
    this.timer = setTimeout(() => {
      this.pin.set('');
      this.busy.set(false);
    }, 600);
  }

  protected onInput(value: string): void {
    if (value.length > 0 && this.wrong()) {
      this.wrong.set(false);
      this.hint.set('Inserisci il PIN per sbloccare');
    }
  }

  /** Forget the PIN and sign out: the next sign-in needs the password (and 2FA). */
  protected async forgot(): Promise<void> {
    const email = this.session.me()?.user.email;
    this.lock.removePin();
    await this.session.logout();
    await this.router.navigate(['/login'], { queryParams: email ? { email } : {} });
  }
}
