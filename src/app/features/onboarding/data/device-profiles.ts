import { Injectable, signal } from '@angular/core';
import { Me } from '../../../core/api/models';

/**
 * People who have signed in on this device (1.6 "Chi usa l'app"). Only what the picker needs is kept: no tokens,
 * no amounts. Saved after each successful sign-in; the email lets a switch prefill the login form.
 */
export interface DeviceProfile {
  userId: string;
  personId: string;
  email: string;
  displayName: string;
  initials: string;
  color: string;
  /** ISO timestamp of the last sign-in or unlock here. */
  lastAccessAt: string;
}

const KEY = 'mu.device-profiles';

function read(): DeviceProfile[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as DeviceProfile[];
  } catch {
    return [];
  }
}

@Injectable({ providedIn: 'root' })
export class DeviceProfiles {
  readonly list = signal<DeviceProfile[]>(read());

  /** Record (or refresh) the signed-in person as a profile of this device. */
  remember(me: Me | null): void {
    if (!me) return;
    const profile: DeviceProfile = {
      userId: me.user.id,
      personId: me.person.id,
      email: me.user.email,
      displayName: me.person.displayName,
      initials: me.person.initials,
      color: me.person.color,
      lastAccessAt: new Date().toISOString(),
    };
    this.save([profile, ...this.list().filter((p) => p.userId !== profile.userId)]);
  }

  forget(userId: string): void {
    this.save(this.list().filter((p) => p.userId !== userId));
  }

  byPerson(personId: string): DeviceProfile | undefined {
    return this.list().find((p) => p.personId === personId);
  }

  private save(list: DeviceProfile[]): void {
    this.list.set(list);
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch {
      // Storage blocked: the picker only shows the current person.
    }
  }
}

/** "ultimo accesso oggi" / "ieri" / "il 3 dic", relative to now. */
export function lastAccessLabel(iso: string | undefined): string {
  if (!iso) return 'mai su questo dispositivo';
  const then = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(then)) / 86_400_000);
  if (days <= 0) return 'ultimo accesso oggi';
  if (days === 1) return 'ultimo accesso ieri';
  return `ultimo accesso il ${then.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}`;
}
