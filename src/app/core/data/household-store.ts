import { Injectable, computed, signal } from '@angular/core';
import { Account, Person } from '../models/finance';

/**
 * Mock household: people, accounts, the active account and the "hide amounts" privacy toggle.
 * Shared by Home (2.1), account switcher (8.1), family (8.2) and member screens (8.x).
 */
@Injectable({ providedIn: 'root' })
export class HouseholdStore {
  readonly me = signal<Person>({ id: 'papa', name: 'Papà', initials: 'P', tone: 'primary', role: 'Proprietario' });

  readonly people = signal<Person[]>([
    { id: 'papa', name: 'Papà', initials: 'P', tone: 'primary', role: 'Proprietario' },
    { id: 'mamma', name: 'Mamma', initials: 'M', tone: 'tertiary', role: 'Co-titolare' },
    { id: 'ethan', name: 'Ethan', initials: 'E', tone: 'success', role: 'Figlio · 6 anni' },
    { id: 'carol', name: 'Carol', initials: 'C', tone: 'warning', role: 'Figlia' },
  ]);

  readonly accounts = signal<Account[]>([
    { id: 'personale', name: 'Personale', initials: 'P', kind: 'personal', value: 12480, caption: 'solo tu', detail: 'Fineco · Binance · Illimity', owners: ['papa'], tone: 'primary' },
    { id: 'cointestato', name: 'Cointestato', initials: 'PM', kind: 'joint', value: 8210, caption: 'tu e Mamma', detail: 'Con Mamma · co-titolari', owners: ['papa', 'mamma'], tone: 'secondary' },
    { id: 'ethan', name: 'Conto Ethan', initials: 'E', kind: 'child', value: 3150, caption: '6 anni · PAC', detail: 'Sei tutore', owners: ['ethan'], tone: 'tertiary' },
    { id: 'mamma', name: 'Mamma', initials: 'M', kind: 'personal', value: 6000, caption: 'sola lettura', detail: 'Personale · sola lettura', owners: ['mamma'], tone: 'tertiary' },
    { id: 'carol', name: 'Conto Carol', initials: 'C', kind: 'child', value: 1240, caption: 'Figlia', detail: 'Figlia', owners: ['carol'], tone: 'warning' },
    { id: 'prova', name: 'Prova · Casa 2030', initials: 'P', kind: 'sandbox', value: 0, caption: 'simulazione', detail: 'Simulazione, nessun soldo vero', owners: ['papa'], tone: 'neutral' },
  ]);

  readonly activeAccountId = signal('personale');
  readonly activeAccount = computed(() => this.accounts().find((a) => a.id === this.activeAccountId()) ?? this.accounts()[0]);

  /** Total shown as "Famiglia € 29.840" in the mockups. */
  readonly familyTotal = signal(29840);

  /** Eye toggle in Home's top bar: masks amounts. */
  readonly hideAmounts = signal(false);

  switchTo(accountId: string): void {
    this.activeAccountId.set(accountId);
  }

  toggleHideAmounts(): void {
    this.hideAmounts.update((v) => !v);
  }
}
