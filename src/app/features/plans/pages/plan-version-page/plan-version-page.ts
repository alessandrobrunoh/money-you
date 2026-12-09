import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { EuroPipe, NumberPipe, PercentPipe, formatEuro, formatPoints } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { KeyValue } from '../../../../shared/ui/key-value/key-value';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { wizardState } from '../../../../shared/ui/step-indicator/wizard';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  STATUS_VIEW,
  categoryColor,
  itemCatalog,
  itemChangeRows,
  itemDetail,
  itemPct,
  pctLabel,
  rowColor,
  shortDate,
  versionPeriod,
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

/** 4.8 Versione del piano — one version read-only: items, targets, signatures and what changed from the one before. */
@Component({
  selector: 'mu-plan-version-page',
  imports: [
    RouterLink,
    EuroPipe,
    NumberPipe,
    PercentPipe,
    Badge,
    BottomActions,
    Button,
    Callout,
    Card,
    ErrorState,
    KeyValue,
    List,
    ListIcon,
    ListItem,
    Page,
    SectionHeader,
    TopAppBar,
  ],
  templateUrl: './plan-version-page.html',
  styleUrl: './plan-version-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanVersionPage {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly api = inject(PlansApi);
  protected readonly wizard = wizardState('plan');

  /** Route param `:id`. */
  readonly id = input.required<string>();

  private readonly plansRes = plansResource();
  private readonly detailRes = planDetailResource(() => this.id());
  private readonly platformsRes = platformsResource();
  private readonly instrumentsRes = instrumentsResource();

  private readonly summary = computed(() =>
    this.plansRes.hasValue() ? (this.plansRes.value().find((p) => p.id === this.id()) ?? null) : null,
  );
  /** The version just before this one by number, whatever its status: the history compares each step. */
  protected readonly previous = computed(() => {
    const me = this.summary();
    if (!me || !this.plansRes.hasValue()) return null;
    return (
      this.plansRes
        .value()
        .filter((p) => p.number < me.number)
        .sort((a, b) => b.number - a.number)[0] ?? null
    );
  });
  private readonly diffRes = planDiffResource(
    () => this.id(),
    () => this.previous()?.id,
  );

  protected readonly plan = computed(() => {
    const d = this.detailRes.hasValue() ? this.detailRes.value() : null;
    return d && d.id === this.id() ? d : null;
  });
  protected readonly loadError = computed(() => this.detailRes.error() ?? null);
  protected readonly title = computed(() => {
    const p = this.plan();
    return p ? versionTitle(p) : 'Versione del piano';
  });

  protected reload(): void {
    this.plansRes.reload();
    this.detailRes.reload();
    this.diffRes.reload();
  }

  protected readonly status = computed(() => {
    const p = this.plan();
    return p ? STATUS_VIEW[p.status] : null;
  });

  /** Who and when, as label / value rows. */
  protected readonly facts = computed(() => {
    const p = this.plan();
    const s = this.summary();
    if (!p) return [];
    const proposer = p.submitter ?? s?.submitter ?? s?.creator ?? null;
    const out: { label: string; value: string }[] = [];
    if (proposer) out.push({ label: p.status === 'draft' ? 'Bozza di' : 'Proposta da', value: proposer.displayName });
    out.push({ label: 'Creata il', value: shortDate(p.createdAt) });
    if (p.submittedAt) out.push({ label: 'Inviata il', value: shortDate(p.submittedAt) });
    if (s?.approvedAt) out.push({ label: 'Approvata il', value: shortDate(s.approvedAt) });
    if (s?.rejectedAt) out.push({ label: 'Rifiutata il', value: shortDate(s.rejectedAt) });
    const period = versionPeriod(p);
    if (period) out.push({ label: p.status === 'scheduled' ? 'Parte' : 'In vigore', value: period });
    out.push({ label: 'Ogni mese', value: formatEuro(p.monthlyAmount) });
    out.push({ label: 'Tolleranza sui target', value: `± ${formatPoints(p.tolerancePts, { signed: false })}` });
    return out;
  });

  protected readonly items = computed(() => {
    const p = this.plan();
    if (!p) return [];
    const catalog = itemCatalog(
      this.platformsRes.hasValue() ? this.platformsRes.value() : [],
      this.instrumentsRes.hasValue() ? this.instrumentsRes.value() : [],
    );
    return [...p.items]
      .sort((a, b) => a.sort - b.sort)
      .map((item, i) => ({
        id: item.id,
        name: item.label,
        detail: itemDetail(item, catalog),
        amount: item.resolvedAmount,
        pct: pctLabel(itemPct(item, p.monthlyAmount)),
        color: rowColor(item.kind, i),
      }));
  });

  protected readonly targets = computed(() =>
    (this.plan()?.targets ?? [])
      .filter((t) => t.targetPct !== null)
      .map((t) => ({ id: t.categoryId, label: t.label, pct: pctLabel(t.targetPct ?? 0), color: categoryColor(t.color) })),
  );

  private readonly diff = computed(() => {
    const d = this.diffRes.hasValue() ? this.diffRes.value() : null;
    return d && d.plan.id === this.id() && d.against?.id === this.previous()?.id ? d : null;
  });
  protected readonly diffTitle = computed(() => {
    const prev = this.previous();
    return prev ? `Rispetto a v${prev.number}` : '';
  });
  protected readonly changes = computed(() => {
    const d = this.diff();
    return d ? itemChangeRows(d) : [];
  });
  protected readonly targetChanges = computed(() =>
    (this.diff()?.targets ?? []).map((t) => ({ label: t.label, pct: t.after ?? 0, delta: t.deltaPts })),
  );
  protected readonly monthlyChange = computed(() => {
    const d = this.diff();
    if (!d || d.monthlyAmountBefore === null || d.monthlyAmountBefore === d.monthlyAmountAfter) return '';
    return `Ogni mese ${formatEuro(d.monthlyAmountAfter)}, era ${formatEuro(d.monthlyAmountBefore)}`;
  });
  protected readonly unchanged = computed(
    () => !!this.diff() && !this.changes().length && !this.targetChanges().length && !this.monthlyChange(),
  );

  protected readonly approvals = computed(() =>
    (this.plan()?.approvals ?? []).map((a) => ({
      id: a.personId,
      name: a.displayName,
      note:
        a.decision === 'approved'
          ? `Approvato${a.decidedAt ? ` il ${shortDate(a.decidedAt)}` : ''}`
          : a.decision === 'rejected'
            ? `Rifiutato${a.decidedAt ? ` il ${shortDate(a.decidedAt)}` : ''}${a.comment ? ` · ${a.comment}` : ''}`
            : 'In attesa',
      icon: a.decision === 'approved' ? 'check_circle' : a.decision === 'rejected' ? 'block' : 'hourglass_top',
      tone: a.decision === 'approved' ? ('success' as const) : a.decision === 'rejected' ? ('error' as const) : ('warning' as const),
    })),
  );

  protected readonly canEdit = computed(() => this.session.can('plan.edit'));
  /** Drafts are continued and pending versions reviewed; every other version can come back as a new draft. */
  protected readonly action = computed<'continue' | 'review' | 'restore' | null>(() => {
    const p = this.plan();
    if (!p) return null;
    if (p.status === 'draft') return this.canEdit() ? 'continue' : null;
    if (p.status === 'pending_approval') return 'review';
    return this.canEdit() ? 'restore' : null;
  });
  protected readonly restoreLabel = computed(() =>
    this.plan()?.status === 'active' ? 'Duplica come bozza' : 'Ripristina come bozza',
  );

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** A new draft copying this version's targets and items; it goes through approval like any other. */
  protected async restore(): Promise<void> {
    const account = this.session.activeAccountId();
    const p = this.plan();
    if (!account || !p || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const draft = await this.api.createDraft(account, { basedOnId: p.id });
      this.plansRes.reload();
      void this.router.navigate(['/plans/new'], { queryParams: { id: draft.id }, state: this.wizard });
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
