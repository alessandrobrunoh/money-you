import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { DonutChart } from '../../../../shared/charts';
import { EuroPipe } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { ScrollRow } from '../../../../shared/ui/scroll-row/scroll-row';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { wizardState } from '../../../../shared/ui/step-indicator/wizard';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlanLegend, PlanLegendItem } from '../../components/plan-legend/plan-legend';
import {
  categoryColor,
  currentMonth,
  itemCatalog,
  itemDetail,
  itemPct,
  monthName,
  pctLabel,
  rowColor,
  shortDate,
  shortMonth,
  versionTitle,
} from '../../data/plan-view';
import {
  PlansApi,
  instrumentsResource,
  planDetailResource,
  planDiffResource,
  plansResource,
  platformsResource,
} from '../../data/plans-api';
import { PlanDetailDto, PlanDiffDto, PlanListItemDto } from '../../data/plans.dto';

interface Slice {
  label: string;
  pct: number;
  color: string;
  hideInLegend?: boolean;
}

/** Donut slices of a plan: investments by category, savings together, spending and trading as the hidden rest. */
function slices(plan: PlanDetailDto): Slice[] {
  const byKey = new Map<string, Slice>();
  const add = (key: string, label: string, color: string, pct: number, hideInLegend = false) => {
    const s = byKey.get(key);
    if (s) s.pct += pct;
    else byKey.set(key, { label, pct, color, hideInLegend });
  };
  const categories = new Map(plan.targets.map((t) => [t.categoryId, t]));
  for (const item of plan.items) {
    const pct = itemPct(item, plan.monthlyAmount);
    if (item.kind === 'investment') {
      const cat = item.categoryId ? categories.get(item.categoryId) : undefined;
      add(`cat:${cat?.key ?? 'other'}`, cat?.label ?? 'Altro', categoryColor(cat?.color), pct);
    } else if (item.kind === 'savings') {
      add('savings', 'Risparmio', 'var(--mu-primary-light)', pct);
    } else {
      add('rest', 'Spese e trading', 'var(--mu-surface-container-lowest)', pct, true);
    }
  }
  // Investment categories first, then savings, then the hidden rest, as in the mockup.
  const rank = (key: string) => (key === 'rest' ? 2 : key === 'savings' ? 1 : 0);
  return [...byKey.entries()].sort(([a], [b]) => rank(a) - rank(b)).map(([, s]) => s);
}

/** Badges for what a version adds and removes compared with the active one. */
function diffBadges(diff: PlanDiffDto): { label: string; tone: 'success' | 'error' }[] {
  const out: { label: string; tone: 'success' | 'error' }[] = diff.added.map((i) => ({
    label: `+ ${i.label}`,
    tone: 'success',
  }));
  if (diff.removed.length > 2) out.push({ label: `− ${diff.removed.length} voci`, tone: 'error' });
  else for (const i of diff.removed) out.push({ label: `− ${i.label}`, tone: 'error' });
  return out;
}

/** 4.1 I miei piani — active plan, version waiting for approval (or a draft), scheduled version, history. */
@Component({
  selector: 'mu-plans-page',
  imports: [
    RouterLink,
    DonutChart,
    EuroPipe,
    Badge,
    Button,
    Callout,
    Card,
    Fab,
    Icon,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Media,
    Menu,
    Page,
    ScrollRow,
    SectionHeader,
    TopAppBar,
    PlanLegend,
  ],
  templateUrl: './plans-page.html',
  styleUrl: './plans-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlansPage {
  private readonly router = inject(Router);
  /** "Nuovo piano" / "Continua la bozza" start the plan wizard (builder, then approval). */
  protected readonly wizard = wizardState('plan');
  private readonly session = inject(SessionService);
  private readonly household = inject(HouseholdStore);
  private readonly api = inject(PlansApi);

  private readonly plansRes = plansResource();
  private readonly plans = computed(() => (this.plansRes.hasValue() ? this.plansRes.value() : []));

  protected readonly canEdit = computed(() => this.session.can('plan.edit'));
  protected readonly loadError = computed(() => (this.plansRes.error() ? errorMessage(this.plansRes.error()) : null));

  private readonly activeSummary = computed(() => this.plans().find((p) => p.status === 'active') ?? null);
  /** The version waiting for signatures, else the newest draft. */
  private readonly waitingSummary = computed(
    () => this.plans().find((p) => p.status === 'pending_approval') ?? this.plans().find((p) => p.status === 'draft') ?? null,
  );
  protected readonly scheduled = computed(() => this.plans().filter((p) => p.status === 'scheduled'));
  protected readonly empty = computed(
    () => this.plansRes.hasValue() && !this.activeSummary() && !this.waitingSummary() && !this.scheduled().length,
  );

  private readonly activeRes = planDetailResource(() => this.activeSummary()?.id);
  private readonly platformsRes = platformsResource();
  private readonly instrumentsRes = instrumentsResource();
  /** "Tutte le N voci": the full list of monthly contributions under the card (the legend groups them). */
  protected readonly showItems = signal(false);
  private readonly waitingRes = planDetailResource(() => this.waitingSummary()?.id);
  private readonly waitingDiffRes = planDiffResource(() => this.waitingSummary()?.id);

  protected readonly plan = computed(() => {
    const p = this.activeRes.hasValue() ? this.activeRes.value() : null;
    if (!p || p.id !== this.activeSummary()?.id) return null;
    const all = slices(p);
    const catalog = itemCatalog(
      this.platformsRes.hasValue() ? this.platformsRes.value() : [],
      this.instrumentsRes.hasValue() ? this.instrumentsRes.value() : [],
    );
    return {
      id: p.id,
      name: p.name,
      meta: p.effectiveFrom ? `In vigore dal ${shortDate(p.effectiveFrom)}` : 'In vigore',
      monthly: p.monthlyAmount,
      items: p.items.length,
      rows: [...p.items]
        .sort((a, b) => a.sort - b.sort)
        .map((item, i) => {
          const pct = itemPct(item, p.monthlyAmount);
          return {
            id: item.id,
            name: item.label,
            detail: itemDetail(item, catalog),
            amount: item.resolvedAmount,
            pct: pctLabel(pct),
            color: rowColor(item.kind, i),
          };
        }),
      segments: all.map((s) => ({ value: s.pct, color: s.color, label: s.label })),
      legend: all
        .filter((s) => !s.hideInLegend)
        .map<PlanLegendItem>((s) => ({ label: s.label, value: pctLabel(s.pct), color: s.color })),
    };
  });

  protected readonly draft = computed(() => {
    const summary = this.waitingSummary();
    const detail = this.waitingRes.hasValue() ? this.waitingRes.value() : null;
    if (!summary) return null;
    const pending = summary.status === 'pending_approval';
    const author = this.personName(summary.createdBy);
    const kind = pending ? 'Proposta' : 'Bozza';
    const parts = [`${kind}${author ? ` di ${author}` : ''} del ${shortDate(summary.createdAt)}`];
    if (summary.effectiveFrom) parts.push(`partirebbe il ${shortDate(summary.effectiveFrom)}`);
    const diff = this.waitingDiffRes.hasValue() ? this.waitingDiffRes.value() : null;
    return {
      id: summary.id,
      name: summary.name,
      meta: parts.join(' · '),
      pending,
      diffs: diff && diff.plan.id === summary.id ? diffBadges(diff) : [],
      cosign: detail && detail.id === summary.id ? this.cosignText(summary, detail) : '',
    };
  });

  protected readonly hasVersions = computed(() => this.plans().length > 0);

  protected readonly history = computed(() =>
    this.plans()
      .filter((p) => p.status === 'archived')
      .map((p, i) => ({
        id: p.id,
        title: versionTitle(p),
        period: this.period(p),
        monthly: p.monthlyAmount,
        shape: i % 2 === 0 ? ('circle' as const) : ('square' as const),
      })),
  );

  /** Other drafts (the newest one may already be in the card above). */
  protected readonly draftRows = computed(() =>
    this.plans()
      .filter((p) => p.status === 'draft' && p.id !== this.waitingSummary()?.id)
      .map((p) => ({ id: p.id, title: versionTitle(p), period: `bozza del ${shortDate(p.createdAt)}`, monthly: p.monthlyAmount })),
  );

  protected readonly scheduledRows = computed(() =>
    this.scheduled().map((p) => ({
      id: p.id,
      title: versionTitle(p),
      period: p.effectiveFrom ? `dal ${shortDate(p.effectiveFrom)}` : 'programmato',
      monthly: p.monthlyAmount,
    })),
  );

  protected readonly monthlyLabel = `Piano di ${monthName(currentMonth())}`;

  protected readonly planActions = computed<MenuItem[]>(() => [
    { value: '/plans/monthly', label: `Piano di ${monthName(currentMonth())}`, icon: 'event_available' },
    ...(this.canEdit()
      ? [
          { value: '/plans/targets', label: 'Target del patrimonio', icon: 'tune' },
          { value: '/plans/rebalance', label: 'Ribilancia', icon: 'balance' },
        ]
      : []),
    { value: '/plans/versions', label: 'Versioni del piano', icon: 'history' },
  ]);

  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);

  protected go(url: string): void {
    void this.router.navigateByUrl(url);
  }

  /** "Duplica come bozza": a new draft copying the active version's targets and items. */
  protected async duplicate(): Promise<void> {
    const account = this.session.activeAccountId();
    const active = this.activeSummary();
    if (!account || !active || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const draft = await this.api.createDraft(account, { basedOnId: active.id });
      this.plansRes.reload();
      void this.router.navigate(['/plans/new'], { queryParams: { id: draft.id } });
    } catch (err) {
      this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private personName(personId: string | null): string | null {
    if (!personId) return null;
    if (personId === this.session.me()?.person.id) return this.session.me()?.person.displayName ?? null;
    return this.household.people().find((p) => p.id === personId)?.name ?? null;
  }

  private cosignText(summary: PlanListItemDto, detail: PlanDetailDto): string {
    if (summary.status === 'draft') return 'Non ancora inviata: completala e mandala in approvazione';
    const me = this.session.me()?.person.id;
    const mine = detail.approvals.find((a) => a.personId === me);
    const others = detail.approvals.filter((a) => a.personId !== me && a.decision === 'pending').map((a) => a.displayName);
    if (mine?.decision === 'pending') return others.length ? `Serve il tuo ok e quello di ${others.join(', ')}` : 'Manca il tuo ok';
    if (others.length) {
      const joint = this.session.activeAccount()?.kind === 'joint';
      return `${joint ? 'Conto cointestato: in' : 'In'} attesa di ${others.join(', ')}`;
    }
    return `Approvata da ${detail.approvedCount} su ${detail.approvals.length}`;
  }

  private period(p: PlanListItemDto): string {
    const from = p.effectiveFrom ? shortMonth(p.effectiveFrom) : null;
    const to = p.effectiveTo ? shortMonth(p.effectiveTo) : null;
    if (from && to) return `${from} – ${to}`;
    return from ?? to ?? '';
  }
}
