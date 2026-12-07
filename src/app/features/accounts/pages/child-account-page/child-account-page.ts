import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { BarChart, BarDatum, Legend, LegendItem, LineChart, LineSeries, ProgressRing } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Shape } from '../../../../shared/ui/shape/shape';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { Slider } from '../../../../shared/ui/slider/slider';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AccountsApi } from '../../data/accounts-api';
import { ChildPolicyInput } from '../../data/accounts.dto';
import {
  addYears,
  approvalTitle,
  formatMonthYear,
  formatMonthYearLong,
  toneOf,
} from '../../data/accounts.config';
import { DEFAULT_RETURN_PCT, glidePath, projectChild } from '../../data/child-projection';

interface Contributor {
  name: string;
  detail: string;
  amount: number;
  /** Initials avatar or icon. */
  initials?: string;
  icon?: string;
  shape: ShapeName;
  tone: MuTone;
}

const GIFT_LOOKS: { shape: ShapeName; tone: MuTone }[] = [
  { shape: 'flower', tone: 'tertiary' },
  { shape: 'gem', tone: 'warning' },
  { shape: 'leaf', tone: 'secondary' },
];

const COUNT_WORDS = ['Nessuna', 'Una', 'Due', 'Tre', 'Quattro', 'Cinque'];

/** The three guardian rules, as fields of the child policy. */
type RuleKey = 'withdrawApprovals' | 'beneficiaryViewAge' | 'transferAge';

interface Rule {
  key: RuleKey;
  icon: string;
  headline: string;
  detail: string;
  value: number;
  /** Slider range; `min === max` means there is nothing to choose. */
  min: number;
  max: number;
  label: string;
  format: (v: number) => string;
}

const years = (v: number) => `${v} anni`;
const signatures = (v: number) => `${v} ${v === 1 ? 'firma' : 'firme'}`;

/**
 * 8.6 Conto figlio — hero, projection to 18, risk glide path, contributors, gift link, guardian rules.
 * Balance from `/accounts`; age, guardians and rules from `/child-policy`; target and return from the account's
 * goal (`/goals`); year-to-date gain from the 1-year history; contributors from this year's transactions (PAC,
 * gifts, deposits); current equity share from `/portfolio`. Requests on this account waiting for the caller's
 * signature are shown above the rules and open the members screen, where they can be signed.
 *
 * A guardian with `account.manage` changes a rule from its sheet (`PUT /child-policy`): with one guardian it applies
 * at once; with more it becomes a request the others sign (202), shown in the sheet until it is decided.
 */
@Component({
  selector: 'mu-child-account-page',
  imports: [
    RouterLink, TopAppBar, Page, Card, Shape, ProgressRing, LineChart, BarChart, Legend, SectionHeader, List, ListItem,
    ListIcon, Avatar, Media, Button, IconButton, Icon, Menu, BottomSheet, Callout, Slider, StrongAuthSheet, EuroPipe,
  ],
  templateUrl: './child-account-page.html',
  styleUrl: './child-account-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChildAccountPage {
  private readonly household = inject(HouseholdStore);
  private readonly session = inject(SessionService);
  private readonly api = inject(AccountsApi);
  private readonly router = inject(Router);
  private readonly auth = viewChild.required(StrongAuthSheet);

  /** Route param `:id` (account UUID). */
  readonly id = input<string>();

  private readonly today = new Date();
  private readonly policyRes = this.api.childPolicyResource(() => this.id());
  private readonly goalsRes = this.api.accountGoalsResource(() => this.id());
  private readonly historyRes = this.api.historyResource(() => this.id());
  private readonly portfolioRes = this.api.portfolioResource(() => this.id());
  private readonly transactionsRes = this.api.transactionsResource(() => this.id(), `${this.today.getFullYear()}-01-01`);
  private readonly approvalsRes = this.api.approvalsResource(() => !!this.id());

  private readonly account = computed(() => this.household.accountRows().find((a) => a.id === this.id()));
  private readonly policy = computed(() => (this.policyRes.hasValue() ? this.policyRes.value() : null));
  private readonly kid = computed(() => {
    const id = this.policy()?.beneficiary?.id ?? this.account()?.beneficiaryPersonId;
    return this.household.personRows().find((p) => p.id === id);
  });
  private readonly kidName = computed(() => this.kid()?.displayName ?? this.policy()?.beneficiary?.displayName ?? '');
  private readonly goal = computed(() =>
    (this.goalsRes.hasValue() ? this.goalsRes.value().goals : []).find((g) => !g.archivedAt),
  );

  /** Balance comes from the household store (shared with 8.1 / 8.2). */
  protected readonly balance = computed(() => this.account()?.totalValue ?? 0);
  protected readonly yearDelta = computed(() => Math.round(this.historyRes.hasValue() ? this.historyRes.value().gain : 0));

  private readonly transferAge = computed(() => this.policy()?.transferAge ?? 18);
  /** When the account passes to the child (birth date + transfer age; the goal deadline as a fallback). */
  private readonly transferDate = computed(() => {
    const birth = this.kid()?.birthDate;
    if (birth) return addYears(birth, this.transferAge());
    const deadline = this.goal()?.deadline;
    return deadline ? new Date(deadline) : addYears(this.today.toISOString(), this.transferAge());
  });

  protected readonly child = computed(() => {
    const policy = this.policy();
    const account = this.account();
    const age = policy?.beneficiaryAge ?? this.kid()?.age ?? 0;
    const left = Math.max(this.transferAge() - age, 0);
    const meId = this.session.me()?.person.id;
    const guardians = (policy?.guardians ?? []).map((g) => (g.id === meId ? 'tu' : g.displayName));
    if (guardians[0] && guardians[0] !== 'tu' && guardians.includes('tu')) {
      guardians.splice(guardians.indexOf('tu'), 1);
      guardians.unshift('tu');
    }
    return {
      name: account?.name ?? '',
      tutors: guardians.length ? `${guardians.length > 1 ? 'Tutori' : 'Tutore'}: ${joinNames(guardians)}` : '',
      age,
      yearsLeft: left,
      ageNote: `${age} anni · ${left} alla maggiore età`,
    };
  });

  private readonly monthly = computed(
    () => this.policy()?.monthlyContribution ?? this.goal()?.projection.monthlyFunding ?? 0,
  );
  private readonly target = computed(() => this.goal()?.targetAmount ?? this.policy()?.targetAmount ?? 0);
  private readonly projection = computed(() =>
    projectChild(
      this.balance(),
      this.monthly(),
      this.goal()?.expectedReturnPct ?? DEFAULT_RETURN_PCT,
      this.target() || this.balance(),
      this.today,
      this.transferDate(),
    ),
  );

  protected readonly goalView = computed(() => {
    const goal = this.goal();
    const target = this.target();
    const pct = goal ? goal.projection.progressPct : target > 0 ? (this.balance() / target) * 100 : 0;
    const final = this.projection().final;
    const monthly = this.monthly();
    return {
      id: goal?.id ?? null,
      label: `A ${this.transferAge()} anni · ${formatMonthYear(this.transferDate())}`,
      target,
      pct: Math.round(pct),
      estimate:
        monthly > 0
          ? `Stima ${formatEuro(final)} con PAC ${formatEuro(monthly)}/mese`
          : `Stima ${formatEuro(final)} senza versamenti`,
      onTrack: final >= target,
    };
  });

  protected readonly labels = computed(() => this.projection().labels);
  protected readonly series = computed<LineSeries[]>(() => {
    const p = this.projection();
    return [
      { values: p.target, color: 'var(--mu-outline-variant)', width: 2, dashed: true, label: 'Obiettivo' },
      { values: p.base, color: 'var(--mu-success)', area: true, endDot: true, label: 'Stima con PAC' },
    ];
  });
  /** End dot sits 10px below the top of the 80px plot, as in the mockup. */
  protected readonly chartRange = computed(() => {
    const p = this.projection();
    const lo = Math.min(p.base[0] ?? 0, p.target[0] ?? 0);
    const hi = Math.max(p.final, p.target[p.target.length - 1] ?? 0, lo + 1);
    return { min: lo, max: hi + ((hi - lo) / 64) * 4 };
  });

  /** Today's equity share (everything but cash) on the automatic path to the transfer age. */
  private readonly equityPath = computed(() => {
    // By role, not by key: a renamed or custom cash category still counts as cash.
    const categories: readonly { key: string; role?: string; weightPct: number }[] = this.portfolioRes.hasValue()
      ? this.portfolioRes.value().allocation.categories
      : [];
    const isCash = (c: { key: string; role?: string }) => (c.role ? c.role === 'cash' : c.key === 'liquidita');
    const equity = categories.filter((c) => !isCash(c)).reduce((sum, c) => sum + c.weightPct, 0);
    return glidePath(equity, this.child().yearsLeft);
  });
  protected readonly glide = computed<BarDatum[]>(() =>
    this.equityPath().map((equity, i) => ({
      segments: [
        { value: equity, color: i === 0 ? 'var(--mu-success)' : 'var(--mu-success-container)' },
        { value: 100 - equity, color: i === 0 ? 'var(--mu-tertiary)' : 'var(--mu-tertiary-container)' },
      ],
    })),
  );
  protected readonly glideLegend = computed<LegendItem[]>(() => {
    const now = this.equityPath()[0] ?? 0;
    return [
      { color: 'var(--mu-success)', label: `Azionario globale ${now}%` },
      { color: 'var(--mu-tertiary)', label: `Obbligazioni ${100 - now}%` },
    ];
  });

  /** This year's money in: the guardians' PAC, gifts (named in the note: "Regalo · Zio Marco"), deposits. */
  protected readonly contributors = computed<Contributor[]>(() => {
    const items = this.transactionsRes.hasValue() ? this.transactionsRes.value().items : [];
    const me = this.session.me()?.person;
    const guardians = this.child().tutors.replace(/^Tutor[ei]: /, '');
    const groups = new Map<string, Contributor>();
    const add = (key: string, make: () => Contributor, amount: number) => {
      const entry = groups.get(key) ?? make();
      entry.amount += amount;
      groups.set(key, entry);
    };
    let gifts = 0;
    for (const t of items) {
      if (t.reversedBy || t.reversalOf || t.amount <= 0) continue;
      if (t.kind === 'pac') {
        add('pac', () => ({
          name: capitalize(guardians || 'Tutori'),
          detail: 'PAC mensile',
          amount: 0,
          initials: me?.initials ?? 'T',
          shape: 'cookie',
          tone: toneOf(me?.color),
        }), t.amount);
      } else if (t.kind === 'gift') {
        const [what, who] = splitNote(t.note);
        const look = GIFT_LOOKS[gifts % GIFT_LOOKS.length]!;
        add(`gift:${who ?? what}`, () => {
          gifts++;
          return {
            name: who ?? 'Regalo',
            detail: who ? what : 'Regalo',
            amount: 0,
            icon: /compleann/i.test(what) ? 'cake' : 'redeem',
            ...look,
          };
        }, t.amount);
      } else if (t.kind === 'deposit' || t.kind === 'transfer_in') {
        add('deposit', () => ({ name: 'Versamenti', detail: 'Bonifici e trasferimenti', amount: 0, icon: 'savings', shape: 'clover', tone: 'success' }), t.amount);
      }
    }
    return [...groups.values()].sort((a, b) => b.amount - a.amount);
  });

  protected readonly rules = computed<Rule[]>(() => {
    const policy = this.policy();
    if (!policy) return [];
    const kid = this.kidName() || 'Il figlio';
    const birth = this.kid()?.birthDate;
    const n = policy.withdrawApprovals;
    const signers = n === 2 && policy.guardians.length === 2 ? 'entrambi i tutori' : n === 1 ? 'un tutore' : `${n} tutori`;
    const viewDate = birth ? addYears(birth, policy.beneficiaryViewAge) : null;
    const noticeDays = policy.transferNoticeDays;
    const notice =
      noticeDays % 30 === 0 && noticeDays >= 30
        ? `${noticeDays / 30} ${noticeDays === 30 ? 'mese' : 'mesi'}`
        : `${noticeDays} giorni`;
    return [
      {
        key: 'withdrawApprovals',
        icon: 'draw',
        headline: `${COUNT_WORDS[n] ?? n} ${n === 1 ? 'firma' : 'firme'} per i prelievi`,
        detail: `Ogni prelievo dal conto di ${kid} richiede la conferma di ${signers}.`,
        value: n,
        // No more signatures than guardians (the API allows up to 5).
        min: 1,
        max: Math.max(1, Math.min(5, policy.guardians.length)),
        label: 'Firme per i prelievi',
        format: signatures,
      },
      {
        key: 'beneficiaryViewAge',
        icon: 'visibility',
        headline: `${kid} vede il conto da ${policy.beneficiaryViewAge} anni`,
        detail:
          viewDate && viewDate > this.today
            ? `Da ${formatMonthYearLong(viewDate)} ${kid} potrà vedere saldo e versamenti, senza poter fare operazioni.`
            : `${kid} può già vedere saldo e versamenti, senza poter fare operazioni.`,
        value: policy.beneficiaryViewAge,
        min: 0,
        max: Math.min(18, policy.transferAge),
        label: `Età da cui ${kid} vede il conto`,
        format: years,
      },
      {
        key: 'transferAge',
        icon: 'cake',
        headline: `Passaggio automatico a ${policy.transferAge} anni`,
        detail: `A ${formatMonthYearLong(this.transferDate())} il conto passa a ${kid}; i tutori ricevono un avviso ${notice} prima.`,
        value: policy.transferAge,
        min: Math.max(18, policy.beneficiaryViewAge),
        max: 30,
        label: 'Età del passaggio',
        format: years,
      },
    ];
  });

  /** Guardians with `account.manage` may change the rules (not while a change waits for signatures). */
  protected readonly canEditRules = computed(() => !!this.id() && this.session.can('account.manage', this.id()));
  /** A rule change waiting for the other guardians. */
  protected readonly pendingRules = computed(() => {
    const pending = this.policy()?.pendingChange;
    if (!pending || pending.status !== 'pending') return null;
    const by = pending.requestedBy?.displayName;
    return `Nuove regole in attesa di firma: ${pending.approvals} di ${pending.minApprovals}${by ? `, chieste da ${by}` : ''}.`;
  });

  /** Requests on this account waiting for the caller's signature (signed from the members screen). */
  protected readonly approvals = computed(() =>
    (this.approvalsRes.hasValue() ? this.approvalsRes.value() : [])
      .filter((a) => a.accountId === this.id() && a.myDecision === 'pending')
      .map((a) => ({ id: a.id, title: approvalTitle(a.action), detail: `${a.requestedBy?.displayName ?? 'Un tutore'} chiede la tua firma` })),
  );

  protected readonly menuItems: MenuItem<string>[] = [
    { value: 'members', label: 'Tutori e permessi', icon: 'group' },
    { value: 'family', label: 'Vista famiglia', icon: 'family_restroom' },
  ];

  /** Local only: there is no gift-link endpoint yet (`gift_link.manage` is not in the API). */
  protected readonly shared = signal(false);
  /** The rule whose sheet is open (follows reloads of the policy). */
  private readonly ruleKey = signal<RuleKey | null>(null);
  protected readonly rule = computed(() => this.rules().find((r) => r.key === this.ruleKey()) ?? null);
  protected readonly ruleOpen = computed(() => this.rule() !== null);
  protected readonly ruleEditable = computed(() => {
    const r = this.rule();
    return !!r && this.canEditRules() && !this.pendingRules() && r.max > r.min;
  });
  /** Slider value in the sheet; back to the saved value whenever the rule changes. */
  protected readonly draft = linkedSignal(() => this.rule()?.value ?? 0);
  protected readonly ruleChanged = computed(() => this.ruleEditable() && this.draft() !== this.rule()?.value);
  protected readonly savingRule = signal(false);
  protected readonly ruleError = signal<string | null>(null);

  protected share(): void {
    this.shared.set(true);
  }

  protected openRule(key: RuleKey): void {
    this.ruleError.set(null);
    this.ruleKey.set(key);
  }

  protected closeRule(): void {
    this.ruleKey.set(null);
  }

  protected async saveRule(): Promise<void> {
    const id = this.id();
    const policy = this.policy();
    const rule = this.rule();
    if (!id || !policy || !rule || !this.ruleChanged() || this.savingRule()) return;
    const next: ChildPolicyInput = {
      withdrawApprovals: policy.withdrawApprovals,
      beneficiaryViewAge: policy.beneficiaryViewAge,
      transferAge: policy.transferAge,
      transferNoticeDays: policy.transferNoticeDays,
      targetAmount: policy.targetAmount,
      monthlyContribution: policy.monthlyContribution,
      [rule.key]: this.draft(),
    };
    this.savingRule.set(true);
    this.ruleError.set(null);
    try {
      const result = await this.auth().run(() => this.api.putChildPolicy(id, next));
      if (result === undefined) return;
      this.policyRes.reload();
      // Applied: done. Pending: the sheet stays open and shows the request once the policy reloads.
      if (result.applied) this.closeRule();
      else this.approvalsRes.reload();
    } catch (err) {
      this.ruleError.set(errorMessage(err));
    } finally {
      this.savingRule.set(false);
    }
  }

  protected onMenu(value: string): void {
    if (value === 'family') void this.router.navigateByUrl('/family');
    else void this.router.navigate(['/accounts', this.id(), 'members']);
  }
}

/** "tu", "tu e Mamma", "tu, Mamma e Nonna". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Regalo di compleanno · Nonna Carla" → ["Regalo di compleanno", "Nonna Carla"]. */
function splitNote(note: string | null): [string, string | undefined] {
  const parts = (note ?? '').split(' · ');
  if (parts.length < 2) return [parts[0] || 'Regalo', undefined];
  return [parts.slice(0, -1).join(' · '), parts[parts.length - 1]];
}
