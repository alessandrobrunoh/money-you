import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { DonutChart } from '../../../../shared/charts';
import { formatNumber } from '../../../../shared/format';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { Shape } from '../../../../shared/ui/shape/shape';
import { Slider } from '../../../../shared/ui/slider/slider';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlanLegend, PlanLegendItem } from '../../components/plan-legend/plan-legend';
import { StrongAuthSheet, withStrongAuth } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { categoryColor, categoryShape, pctLabel, targetsSumming100 } from '../../data/plan-view';
import { PlansApi } from '../../data/plans-api';

/** Tolerance slider range ("± 2 pt"); the server accepts up to 20. */
const TOLERANCE = { max: 5, step: 0.5 };

/**
 * 4.5 Target — portfolio targets per category (D3: the stock, not the monthly flows) and the drift tolerance.
 * Targets live on plan versions and only drafts can be edited, so saving creates a new version from the active one
 * with the new targets and submits it: it is in force at once on a single-holder account, otherwise it waits for the
 * other holders' signatures (4.3).
 */
@Component({
  selector: 'mu-targets-page',
  imports: [
    RouterLink,
    DonutChart,
    BottomActions,
    Button,
    Callout,
    Card,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Page,
    Shape,
    Slider,
    TopAppBar,
    PlanLegend,
    StrongAuthSheet,
  ],
  templateUrl: './targets-page.html',
  styleUrl: './targets-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TargetsPage {
  private readonly store = inject(PortfolioStore);
  private readonly router = inject(Router);
  private readonly nav = inject(NavigationHistory);
  private readonly session = inject(SessionService);
  private readonly api = inject(PlansApi);
  private readonly auth = viewChild.required(StrongAuthSheet);

  private readonly summary = computed(() => this.store.summary());
  private readonly activePlanId = computed(() => this.summary()?.activePlan?.id ?? null);
  protected readonly canEdit = computed(() => this.session.can('plan.edit'));
  protected readonly loading = computed(() => !this.summary() && !this.store.error());
  protected readonly loadError = computed(() => (this.store.error() && !this.summary() ? errorMessage(this.store.error()) : null));
  /** Targets live on a plan: without an active one there is nothing to save them on. */
  protected readonly noPlan = computed(() => !!this.summary() && !this.activePlanId());

  /** One card per portfolio category, with its slider. */
  protected readonly groups = computed(() =>
    (this.summary()?.allocation.categories ?? []).map((c, i) => ({
      id: c.categoryId,
      key: c.key,
      label: c.label,
      shape: categoryShape(i),
      color: categoryColor(c.color),
      sliderLabel: `Oggi ${pctLabel(c.weightPct)} del patrimonio`,
    })),
  );

  private readonly initialValues = computed<Record<string, number>>(() =>
    Object.fromEntries((this.summary()?.allocation.categories ?? []).map((c) => [c.categoryId, c.targetPct ?? 0])),
  );
  private readonly initialTolerance = computed(
    () => this.summary()?.activePlan?.tolerancePts ?? this.summary()?.allocation.tolerancePts ?? 2,
  );

  /** Slider values by category id; reset when the active account's portfolio reloads. */
  protected readonly values = linkedSignal(() => ({ ...this.initialValues() }));
  protected readonly tolerance = linkedSignal(() => this.initialTolerance());
  protected readonly toleranceMax = computed(() => Math.max(TOLERANCE.max, this.initialTolerance()));
  protected readonly toleranceStep = TOLERANCE.step;

  protected readonly total = computed(
    () => Math.round(Object.values(this.values()).reduce((a, b) => a + b, 0) * 10) / 10,
  );
  protected readonly balanced = computed(() => Math.abs(this.total() - 100) < 0.05);

  protected readonly segments = computed(() =>
    this.groups().map((g) => ({ value: this.values()[g.id] ?? 0, color: g.color, label: g.label })),
  );

  protected readonly legend = computed<PlanLegendItem[]>(() =>
    this.groups().map((g) => ({ label: g.label, value: pctLabel(this.values()[g.id] ?? 0), color: g.color })),
  );

  protected readonly pctLabel = pctLabel;
  protected readonly toleranceLabel = (v: number) => `± ${formatNumber(v, { decimals: Number.isInteger(v) ? 0 : 1 })} pt`;

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Draft created by a save that did not complete (reused on retry). */
  private draftId: string | null = null;

  protected setValue(id: string, value: number): void {
    this.values.update((v) => ({ ...v, [id]: value }));
  }

  /** Scales every target in proportion so they add up to 100% (PL10 "porta a 100%"). */
  protected rescale(): void {
    const scaled = targetsSumming100(this.groups().map((g) => ({ categoryId: g.id, targetPct: this.values()[g.id] ?? 0 })));
    if (scaled) this.values.set(Object.fromEntries(scaled.map((t) => [t.categoryId, t.targetPct])));
  }

  protected retry(): void {
    this.store.reload();
  }

  protected reset(): void {
    this.values.set({ ...this.initialValues() });
    this.tolerance.set(this.initialTolerance());
  }

  protected async save(): Promise<void> {
    const account = this.session.activeAccountId();
    const activeId = this.activePlanId();
    if (!this.balanced() || this.busy() || !account) return;
    if (!activeId) {
      this.error.set('Serve un piano attivo: creane uno da I miei piani.');
      return;
    }
    const targets = targetsSumming100(this.groups().map((g) => ({ categoryId: g.id, targetPct: this.values()[g.id] ?? 0 })));
    if (!targets) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const draftId =
        this.draftId ?? (await this.api.createDraft(account, { basedOnId: activeId, tolerancePts: this.tolerance() })).id;
      this.draftId = draftId;
      await this.api.putTargets(account, draftId, targets);
      const result = await withStrongAuth(this.auth(), () => this.api.submit(account, draftId));
      this.draftId = null;
      if (!result || result.status === 'pending_approval') {
        // Password step cancelled, or other holders must sign: continue on the approval screen.
        void this.router.navigate(['/plans/approve'], { queryParams: { id: draftId } });
        return;
      }
      this.store.reload();
      this.nav.finish('/plans');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
