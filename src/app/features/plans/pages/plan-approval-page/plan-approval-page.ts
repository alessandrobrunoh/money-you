import { ChangeDetectionStrategy, Component, computed, inject, input, signal, viewChild } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { SessionService } from '../../../../core/auth/session';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { NumberPipe, PercentPipe, formatEuro } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { injectInWizard, wizardState } from '../../../../shared/ui/step-indicator/wizard';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { StrongAuthSheet, withStrongAuth } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { currentMonth, itemPct, longDate, monthName, shortDate } from '../../data/plan-view';
import { PlansApi, planDetailResource, planDiffResource, plansResource } from '../../data/plans-api';
import { PlanDetailDto, PlanStatus } from '../../data/plans.dto';

const STATUS_NOTE: Partial<Record<PlanStatus, string>> = {
  active: 'Questa versione è già in vigore.',
  scheduled: 'Approvata: entrerà in vigore all’inizio del mese indicato.',
  archived: 'Questa versione è nello storico.',
  rejected: 'Questa versione è stata rifiutata.',
  withdrawn: 'Questa versione è stata ritirata.',
};

const APPROVER_LOOK = [
  { shape: 'cookie', tone: 'primary' },
  { shape: 'flower', tone: 'tertiary' },
  { shape: 'square', tone: 'secondary' },
] as const;

/** 4.3 Approva piano — comparison with the active version, signatures, submit / approve / reject / withdraw. */
@Component({
  selector: 'mu-plan-approval-page',
  imports: [
    NumberPipe,
    PercentPipe,
    Avatar,
    Badge,
    BottomActions,
    Button,
    Callout,
    ErrorState,
    List,
    ListIcon,
    ListItem,
    Page,
    SectionHeader,
    StatGrid,
    StatTile,
    TopAppBar,
    StrongAuthSheet,
  ],
  templateUrl: './plan-approval-page.html',
  styleUrl: './plan-approval-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanApprovalPage {
  protected readonly nav = inject(NavigationHistory);
  /** "Passo 2 di 2" only when the builder sent us here; not from "Rivedi e approva" or for the second approver. */
  protected readonly inWizard = injectInWizard('plan');
  protected readonly wizard = wizardState('plan');
  private readonly session = inject(SessionService);
  private readonly portfolio = inject(PortfolioStore);
  private readonly api = inject(PlansApi);
  private readonly auth = viewChild.required(StrongAuthSheet);

  /** `?id=` of the version; without it the first one waiting for signatures (or the newest draft). */
  readonly id = input<string>();

  private readonly plansRes = plansResource();
  private readonly plans = computed(() => (this.plansRes.hasValue() ? this.plansRes.value() : []));
  private readonly planId = computed(
    () =>
      this.id() ??
      this.plans().find((p) => p.status === 'pending_approval')?.id ??
      this.plans().find((p) => p.status === 'draft')?.id ??
      null,
  );
  private readonly detailRes = planDetailResource(this.planId);
  private readonly diffRes = planDiffResource(this.planId);

  protected readonly plan = computed(() => {
    const d = this.detailRes.hasValue() ? this.detailRes.value() : null;
    return d && d.id === this.planId() ? d : null;
  });
  private readonly diff = computed(() => {
    const d = this.diffRes.hasValue() ? this.diffRes.value() : null;
    return d && d.plan.id === this.planId() ? d : null;
  });

  protected readonly empty = computed(() => this.plansRes.hasValue() && !this.planId());
  protected readonly loadError = computed(() => this.detailRes.error() ?? this.plansRes.error() ?? null);

  protected reload(): void {
    this.plansRes.reload();
    this.detailRes.reload();
  }

  protected readonly compare = computed(() => {
    const p = this.plan();
    const against = this.diff()?.against ?? null;
    // Plan name and a date rather than version numbers (PL7).
    return {
      current: against
        ? { eyebrow: against.effectiveFrom ? `Attivo dal ${shortDate(against.effectiveFrom)}` : 'Attivo', name: against.name }
        : { eyebrow: 'Attivo', name: 'Nessun piano' },
      next: p
        ? { eyebrow: `${p.status === 'draft' ? 'Bozza' : 'Proposta'} del ${shortDate(p.createdAt)}`, name: p.name }
        : { eyebrow: '', name: '' },
    };
  });

  /** Item flows: new share and change in points against the active version. */
  protected readonly changes = computed(() => {
    const d = this.diff();
    if (!d) return [];
    const after = d.monthlyAmountAfter;
    const before = d.monthlyAmountBefore ?? 0;
    return [
      ...d.changed.map((c) => {
        const pct = itemPct(c.after, after);
        return {
          label: c.before.label !== c.after.label ? `${c.after.label} (era ${c.before.label})` : c.after.label,
          pct,
          delta: pct - itemPct(c.before, before),
        };
      }),
      ...d.added.map((i) => ({ label: i.label, pct: itemPct(i, after), delta: itemPct(i, after) })),
      ...d.removed.map((i) => ({ label: i.label, pct: 0, delta: -itemPct(i, before) })),
    ].map((c) => ({ ...c, pct: Math.round(c.pct * 10) / 10, delta: Math.round(c.delta * 10) / 10 }));
  });

  /** Portfolio targets per category (D3: the stock, separate from the flows above). */
  protected readonly targetChanges = computed(() =>
    (this.diff()?.targets ?? []).map((t) => ({ label: t.label, pct: t.after ?? 0, delta: t.deltaPts })),
  );

  protected readonly effects = computed(() => {
    const d = this.diff();
    const p = this.plan();
    if (!d || !p) return [];
    const againstCount = d.against ? this.plans().find((x) => x.id === d.against?.id)?.itemCount : undefined;
    return [
      {
        label: 'Ogni mese',
        value: formatEuro(d.monthlyAmountAfter),
        was: d.monthlyAmountBefore !== null ? `era ${formatEuro(d.monthlyAmountBefore)}` : 'nuovo',
      },
      { label: 'Voci', value: String(p.items.length), was: againstCount !== undefined ? `era ${againstCount}` : 'nuovo' },
    ];
  });

  protected readonly notes = computed(() => {
    const p = this.plan();
    const against = this.diff()?.against;
    if (!p) return [];
    const from = p.effectiveFrom;
    const future = from !== null && from.slice(0, 7) > currentMonth();
    const out: { icon: string; text: string }[] = [
      {
        icon: 'event',
        text: future
          ? `Parte il ${longDate(from)}.${against ? ` ${capitalize(monthName(currentMonth()))} resta con «${against.name}».` : ''}`
          : 'Entra in vigore appena tutti i titolari approvano.',
      },
    ];
    if (against) out.push({ icon: 'history', text: `«${against.name}» va nello storico, puoi sempre consultarlo.` });
    out.push({ icon: 'lock', text: 'Le posizioni attuali non vengono vendute: cambia solo dove vanno i nuovi soldi.' });
    return out;
  });

  protected readonly approvers = computed(() =>
    (this.plan()?.approvals ?? []).map((a, i) => ({
      id: a.personId,
      name: a.displayName,
      initials: a.initials,
      ...APPROVER_LOOK[i % APPROVER_LOOK.length],
      approved: a.decision === 'approved',
      rejected: a.decision === 'rejected',
      note:
        a.decision === 'approved'
          ? `Approvato${a.decidedAt ? ` il ${shortDate(a.decidedAt)}` : ''}`
          : a.decision === 'rejected'
            ? `Rifiutato${a.comment ? ` · ${a.comment}` : ''}`
            : 'In attesa · notificata',
    })),
  );

  protected readonly approvedCount = computed(() => {
    const p = this.plan();
    return p && p.approvals.length ? `${p.approvedCount} di ${p.approvals.length}` : '';
  });

  private readonly myDecision = computed(() => {
    const me = this.session.me()?.person.id;
    return this.plan()?.approvals.find((a) => a.personId === me)?.decision ?? null;
  });

  /** What the bottom actions offer for this version and this person. */
  protected readonly mode = computed<'submit' | 'sign' | 'waiting' | 'closed' | 'none'>(() => {
    const p = this.plan();
    if (!p) return 'none';
    if (p.status === 'draft') return this.session.can('plan.edit') ? 'submit' : 'none';
    if (p.status === 'pending_approval') {
      return this.myDecision() === 'pending' && this.session.can('plan.approve') ? 'sign' : 'waiting';
    }
    return 'closed';
  });
  protected readonly canSelfSign = computed(() => this.session.can('plan.approve'));
  protected readonly canWithdraw = computed(() => {
    const p = this.plan();
    if (!p || p.status !== 'pending_approval' || !this.session.can('plan.edit')) return false;
    // Only the submitter can withdraw; versions submitted before `submittedBy` existed fall back to their creator.
    return (p.submittedBy ?? p.createdBy) === this.session.me()?.person.id;
  });
  protected readonly statusNote = computed(() => {
    const p = this.plan();
    return p ? (STATUS_NOTE[p.status] ?? null) : null;
  });

  protected readonly waitingFor = computed(() => {
    const me = this.session.me()?.person.id;
    return (this.plan()?.approvals ?? []).filter((a) => a.decision === 'pending' && a.personId !== me).map((a) => a.displayName);
  });

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Shown after a signature that still waits for others. */
  protected readonly signed = signal(false);

  protected submit(): Promise<void> {
    return this.run((account, id) => this.api.submit(account, id));
  }

  protected approve(): Promise<void> {
    return this.run((account, id) => this.api.approve(account, id));
  }

  protected reject(): Promise<void> {
    return this.run((account, id) => this.api.reject(account, id));
  }

  protected withdraw(): Promise<void> {
    return this.run((account, id) => this.api.withdraw(account, id), false);
  }

  private async run(action: (account: string, planId: string) => Promise<PlanDetailDto>, strong = true): Promise<void> {
    const account = this.session.activeAccountId();
    const plan = this.plan();
    if (!account || !plan || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const call = () => action(account, plan.id);
      const result = strong ? await withStrongAuth(this.auth(), call) : await call();
      if (!result) return;
      this.plansRes.reload();
      if (result.status === 'pending_approval') {
        // More signatures needed: the request stays open ("in attesa di approvazione").
        this.signed.set(true);
        this.detailRes.reload();
        return;
      }
      if (result.status === 'active') this.portfolio.reload();
      this.nav.finish('/plans');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
