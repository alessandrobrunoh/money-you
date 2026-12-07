import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject, linkedSignal } from '@angular/core';
import { ApiClient, api } from '../api/api-client';
import { AccountDto, HouseholdDetail, PersonDto, PreferencesDto, ROLE_LABEL } from '../api/models';
import { SessionService } from '../auth/session';
import { Account, Person, Tone } from '../models/finance';

const TONES: readonly Tone[] = ['primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'neutral'];

function tone(color: string | null | undefined): Tone {
  return TONES.includes(color as Tone) ? (color as Tone) : 'neutral';
}

function initials(name: string): string {
  const letters = name
    .split(/[\s·]+/)
    .filter((w) => /\p{L}/u.test(w))
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  return (letters || '?').toUpperCase();
}

function personRole(p: PersonDto): string {
  if (p.kind === 'minor') return p.age !== null ? `${p.age} anni` : 'Minore';
  if (p.householdRole === 'admin') return 'Amministratore';
  if (p.householdRole === 'external') return 'Esterno';
  return 'Membro';
}

function toPerson(p: PersonDto): Person {
  return { id: p.id, name: p.displayName, initials: p.initials, tone: tone(p.color), role: personRole(p) };
}

function caption(a: AccountDto): string {
  if (a.isSimulated || a.kind === 'sandbox') return 'simulazione';
  if (a.role === 'viewer' || a.role === 'beneficiary') return 'sola lettura';
  switch (a.kind) {
    case 'joint':
      return 'cointestato';
    case 'child':
      return 'conto figlio';
    default:
      return 'solo tu';
  }
}

function toAccount(a: AccountDto): Account {
  const kindLabel = { personal: 'Personale', joint: 'Cointestato', child: 'Conto figlio', sandbox: 'Simulazione' }[a.kind];
  return {
    id: a.id,
    name: a.name,
    initials: initials(a.name),
    kind: a.kind,
    value: a.totalValue ?? 0,
    caption: caption(a),
    detail: `${kindLabel} · ${ROLE_LABEL[a.role]}`,
    owners: [],
    tone: tone(a.color),
  };
}

/**
 * The household from the API: people, accounts the user can see, the active account and the "hide amounts" toggle.
 * Shared by Home (2.1), account switcher (8.1), family (8.2) and member screens (8.x). Data reloads when the
 * session changes; call `reload()` after a mutation that changes accounts or people.
 */
@Injectable({ providedIn: 'root' })
export class HouseholdStore {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);

  private readonly householdRes = httpResource<HouseholdDetail>(() => (this.session.me() ? api('/household') : undefined));
  private readonly accountsRes = httpResource<AccountDto[]>(() => (this.session.me() ? api('/accounts') : undefined));
  private readonly prefsRes = httpResource<PreferencesDto>(() => (this.session.me() ? api('/me/preferences') : undefined));

  readonly loading = computed(() => this.householdRes.isLoading() || this.accountsRes.isLoading());
  readonly error = computed(() => this.householdRes.error() ?? this.accountsRes.error() ?? null);

  /** Raw API rows, for screens that need fields beyond the shared `Account` model. */
  readonly accountRows = computed(() => (this.accountsRes.hasValue() ? this.accountsRes.value() : []));
  readonly personRows = computed(() => (this.householdRes.hasValue() ? this.householdRes.value().persons : []));
  readonly householdName = computed(() => this.session.me()?.household.name ?? '');

  readonly me = computed<Person>(() => {
    const me = this.session.me();
    const account = this.session.activeAccount();
    return {
      id: me?.person.id ?? '',
      name: me?.person.displayName ?? '',
      initials: me?.person.initials ?? '',
      tone: tone(me?.person.color),
      role: account ? ROLE_LABEL[account.role] : '',
    };
  });

  readonly people = computed<Person[]>(() => this.personRows().map(toPerson));
  readonly accounts = computed<Account[]>(() => this.accountRows().map(toAccount));

  readonly activeAccountId = computed(() => this.session.activeAccountId() ?? this.accounts()[0]?.id ?? '');
  readonly activeAccount = computed(
    () => this.accounts().find((a) => a.id === this.activeAccountId()) ?? this.accounts()[0] ?? EMPTY_ACCOUNT,
  );

  /** Real money across the active household's open accounts (simulations and closed accounts excluded, as in 8.2). */
  readonly familyTotal = computed(() => {
    const householdId = this.session.me()?.household.id;
    return this.accountRows()
      .filter((a) => a.householdId === householdId && !a.isSimulated && a.status !== 'closed')
      .reduce((sum, a) => sum + (a.totalValue ?? 0), 0);
  });

  /** Eye toggle in Home's top bar: masks amounts. Persisted in `/me/preferences`. */
  readonly hideAmounts = linkedSignal(() => (this.prefsRes.hasValue() ? this.prefsRes.value().hideAmounts : false));

  switchTo(accountId: string): void {
    void this.session.switchAccount(accountId);
  }

  toggleHideAmounts(): void {
    const next = !this.hideAmounts();
    this.hideAmounts.set(next);
    void this.client.patch('/me/preferences', { hideAmounts: next }).catch(() => this.hideAmounts.set(!next));
  }

  reload(): void {
    this.householdRes.reload();
    this.accountsRes.reload();
    void this.session.loadMe();
  }
}

const EMPTY_ACCOUNT: Account = {
  id: '',
  name: '',
  initials: '',
  kind: 'personal',
  value: 0,
  caption: '',
  detail: '',
  owners: [],
  tone: 'neutral',
};
