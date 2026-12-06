import { Injectable, computed, inject, signal } from '@angular/core';
import { HouseholdStore } from '../../../core/data/household-store';
import { Person } from '../../../core/models/finance';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../shared/ui/tone/tone';
import { AUTH_PROFILES, AUTH_REJECTED_PIN } from './auth-profiles.mock';

/** A selectable profile: household person + picker metadata. */
export interface AuthProfile {
  person: Person;
  tone: MuTone;
  shape: ShapeName;
  lastAccess: string;
  /** Accounts this person owns or co-owns ("3 conti"). */
  accountCount: number;
}

/**
 * Mock sign-in session shared by 1.6 (pick a profile) and 1.7 (unlock with PIN).
 * Profiles come from `HouseholdStore`.
 */
@Injectable({ providedIn: 'root' })
export class AuthSession {
  private readonly household = inject(HouseholdStore);

  /** Profile chosen on the picker; defaults to the household owner. */
  readonly profileId = signal(this.household.me().id);

  readonly profiles = computed<AuthProfile[]>(() => {
    const people = this.household.people();
    const accounts = this.household.accounts();
    return AUTH_PROFILES.flatMap((meta) => {
      const person = people.find((p) => p.id === meta.personId);
      if (!person) return [];
      return [
        {
          person,
          tone: person.tone as MuTone,
          shape: meta.shape,
          lastAccess: meta.lastAccess,
          accountCount: accounts.filter((a) => a.owners.includes(person.id)).length,
        },
      ];
    });
  });

  readonly profile = computed(() => {
    const list = this.profiles();
    return list.find((p) => p.person.id === this.profileId()) ?? list[0];
  });

  select(personId: string): void {
    this.profileId.set(personId);
  }

  /** Mock PIN verification. */
  verify(pin: string): boolean {
    return /^\d{6}$/.test(pin) && pin !== AUTH_REJECTED_PIN;
  }
}
