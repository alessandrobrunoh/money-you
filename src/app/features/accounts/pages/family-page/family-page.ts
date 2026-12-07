import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AccountDto } from '../../../../core/api/models';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { ChartSegment, DonutChart, Legend, LegendItem, ProgressRing, StackedBar } from '../../../../shared/charts';
import { formatEuro, formatPercent } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AccountsApi } from '../../data/accounts-api';
import { CHILD_SHAPES, donutColor, strongColor } from '../../data/accounts.config';

const HIDDEN = '€ •••';
/** Shared goals shown as rings (the row fits three). */
const MAX_SHARED_GOALS = 3;

interface FamilyRow {
  accountId: string;
  title: string;
  subtitle: string;
  initials: string;
  shape: ShapeName;
  /** Avatar + donut slice colour. */
  color: string;
  value: number;
  amount: string;
  share: string;
  /** Route opened by the row (none = read-only row). */
  link: string | string[] | null;
  /** The row opens Home on this account. */
  switchTo: boolean;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * 8.2 Patrimonio famiglia — dark hero with donut, accounts, owners bar, shared goals. Accounts and people come from
 * `/accounts` and `/household`; ownership from each account's `/shares`; the year-to-date gain from each account's
 * history since 1 January (`range=ytd`); shared goals from `/goals` (goals of joint and child accounts).
 */
@Component({
  selector: 'mu-family-page',
  imports: [
    RouterLink, TopAppBar, Page, Card, DonutChart, Badge, SectionHeader, List, ListItem, Avatar, StackedBar, Legend,
    ProgressRing, Callout, IconButton, Menu, Button,
  ],
  templateUrl: './family-page.html',
  styleUrl: './family-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FamilyPage {
  protected readonly household = inject(HouseholdStore);
  private readonly session = inject(SessionService);
  private readonly api = inject(AccountsApi);
  private readonly router = inject(Router);

  private readonly hidden = this.household.hideAmounts;

  /** Real accounts of the active household (simulations and closed accounts left out). */
  private readonly accounts = computed<AccountDto[]>(() => {
    const householdId = this.session.me()?.household.id;
    return this.household
      .accountRows()
      .filter((a) => a.householdId === householdId && !a.isSimulated && a.status !== 'closed');
  });

  private readonly extrasRes = this.api.familyExtrasResource(() => this.accounts().map((a) => a.id));
  private readonly goalsRes = this.api.familyGoalsResource(() => !!this.session.me());

  private readonly extras = computed(
    () => new Map((this.extrasRes.hasValue() ? this.extrasRes.value() : []).map((e) => [e.accountId, e])),
  );
  private readonly sharesOf = (accountId: string) => this.extras().get(accountId)?.shares?.shares ?? [];

  protected money(value: number, signed = false): string {
    return this.hidden() ? HIDDEN : formatEuro(value, { signed });
  }

  protected readonly total = computed(() => this.money(this.household.familyTotal()));

  /** Market gain since 1 January summed over the accounts (`range=ytd`), as a share of their 1 January value. */
  private readonly ytd = computed(() => {
    let gain = 0;
    let start = 0;
    for (const a of this.accounts()) {
      const history = this.extras().get(a.id)?.history;
      if (!history) continue;
      gain += history.gain;
      start += history.startValue;
    }
    return { gain: Math.round(gain), pct: start > 0 ? (gain / start) * 100 : 0 };
  });
  protected readonly deltaTone = computed(() => (this.ytd().gain < 0 ? 'error' : 'success'));
  protected readonly delta = computed(() => {
    const { gain, pct } = this.ytd();
    const arrow = gain < 0 ? '▼' : '▲';
    return this.hidden()
      ? `${arrow} ${HIDDEN}`
      : `${arrow} ${formatEuro(Math.abs(gain))} · ${formatPercent(pct, { signed: true })}`;
  });

  protected readonly rows = computed<FamilyRow[]>(() => {
    const persons = new Map(this.household.personRows().map((p) => [p.id, p]));
    const me = this.session.me()?.person;
    const total = this.household.familyTotal();
    let child = 0;
    return this.accounts().map((a): FamilyRow => {
      const value = a.totalValue ?? 0;
      const readOnly = a.role === 'viewer' || a.role === 'beneficiary';
      const base = {
        accountId: a.id,
        value,
        amount: this.money(value),
        share: formatPercent(total > 0 ? (value / total) * 100 : 0),
        switchTo: false,
      };
      if (a.kind === 'joint') {
        const holders = this.sharesOf(a.id).map((s) => s.displayName);
        return {
          ...base,
          title: a.name,
          subtitle: holders.length ? holders.join(' e ') : 'Cointestato',
          initials: a.name.charAt(0).toUpperCase(),
          shape: 'square',
          color: donutColor(a.color),
          link: ['/accounts', a.id, 'members'],
        };
      }
      if (a.kind === 'child') {
        const kid = a.beneficiaryPersonId ? persons.get(a.beneficiaryPersonId) : undefined;
        return {
          ...base,
          title: a.name,
          subtitle: a.role === 'guardian' ? 'Tutore: tu' : readOnly ? 'Sola lettura' : 'Conto figlio',
          initials: kid?.initials ?? a.name.charAt(0).toUpperCase(),
          shape: CHILD_SHAPES[child++ % CHILD_SHAPES.length]!,
          color: donutColor(kid?.color ?? a.color),
          link: ['/accounts', 'child', a.id],
        };
      }
      // Personal: named after its owner, as in the mockup ("Papà", "Mamma · sola lettura").
      const shares = this.sharesOf(a.id);
      const owner = shares.length === 1 ? shares[0] : undefined;
      const mine = a.role === 'owner';
      const name = owner?.displayName ?? (mine ? me?.displayName : undefined) ?? a.name;
      return {
        ...base,
        title: name,
        subtitle: readOnly ? 'Personale · sola lettura' : 'Personale',
        initials: owner?.initials ?? (mine ? me?.initials : undefined) ?? name.charAt(0).toUpperCase(),
        shape: mine ? 'cookie' : 'circle',
        color: donutColor(owner?.color ?? (mine ? me?.color : undefined) ?? a.color),
        link: mine ? '/home' : null,
        switchTo: mine,
      };
    });
  });

  protected readonly donut = computed<ChartSegment[]>(() =>
    this.rows().map((r) => ({ value: r.value, color: r.color, label: r.title })),
  );

  /** Each account's value split by its ownership shares; child accounts belong to the child. */
  private readonly owners = computed(() => {
    const totals = new Map<string, number>();
    const add = (personId: string, value: number) => totals.set(personId, (totals.get(personId) ?? 0) + value);
    const meId = this.session.me()?.person.id;
    for (const a of this.accounts()) {
      const value = a.totalValue ?? 0;
      if (value <= 0) continue;
      const shares = this.sharesOf(a.id);
      if (shares.length) for (const s of shares) add(s.personId, (value * s.shareBp) / 10_000);
      else if (a.kind === 'child' && a.beneficiaryPersonId) add(a.beneficiaryPersonId, value);
      else if (a.role === 'owner' && meId) add(meId, value);
    }
    return this.household
      .personRows()
      .filter((p) => totals.has(p.id))
      .map((p) => ({ name: p.displayName, value: Math.round(totals.get(p.id)!), color: strongColor(p.color) }));
  });
  protected readonly ownerSegments = computed<ChartSegment[]>(() =>
    this.owners().map((o) => ({ value: o.value, color: o.color, label: o.name })),
  );
  protected readonly ownerLegend = computed<LegendItem[]>(() =>
    this.owners().map((o) => ({ color: o.color, label: o.name, value: this.money(o.value) })),
  );
  /** "cointestato 50/50": the split of the first joint account. */
  protected readonly ownersNote = computed(() => {
    for (const a of this.accounts()) {
      const shares = this.sharesOf(a.id);
      if (a.kind === 'joint' && shares.length > 1) {
        return `${a.name.toLowerCase()} ${shares.map((s) => Math.round(s.shareBp / 100)).join('/')}`;
      }
    }
    return '';
  });

  protected readonly caption = computed(
    () => `${plural(this.rows().length, 'conto', 'conti')} · ${plural(this.owners().length, 'persona', 'persone')}`,
  );

  /** Goals of the accounts shared with someone (joint and child accounts). */
  protected readonly sharedGoals = computed(() => {
    const shared = new Set(this.accounts().filter((a) => a.kind === 'joint' || a.kind === 'child').map((a) => a.id));
    const goals = this.goalsRes.hasValue() ? this.goalsRes.value().accounts : [];
    return goals
      .filter((g) => shared.has(g.accountId))
      .flatMap((g) => g.goals)
      .filter((g) => !g.archivedAt)
      .slice(0, MAX_SHARED_GOALS)
      .map((g) => ({
        id: g.id,
        name: g.name,
        pct: Math.round(g.projection.progressPct),
        color: strongColor(g.color),
        link: ['/goals', g.id],
      }));
  });

  /** Personal accounts open Home from their row, so their management screen (8.4) is reached from here. */
  protected readonly menuItems = computed<MenuItem<string>[]>(() => {
    const active = this.household.activeAccount();
    return [
      { value: '/accounts/new', label: 'Nuovo conto', icon: 'add' },
      { value: '/accounts/switch', label: 'Cambia conto', icon: 'swap_horiz' },
      ...(active.id
        ? [{ value: `/accounts/${active.id}/members`, label: `Gestisci ${active.name}`, icon: 'manage_accounts' }]
        : []),
    ];
  });

  protected openRow(row: FamilyRow): void {
    if (row.switchTo) this.household.switchTo(row.accountId);
  }

  protected onMenu(url: string): void {
    void this.router.navigateByUrl(url);
  }
}
