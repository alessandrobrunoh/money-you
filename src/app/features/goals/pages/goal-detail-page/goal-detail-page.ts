import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { api } from '../../../../core/api/api-client';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { LineChart, LineSeries, ProgressRing, ReferenceLine } from '../../../../shared/charts';
import { EuroPipe, formatEuro, formatNumber } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { GOAL_TONE_COLOR, formatGoalPct, goalProgress } from '../../data/goal-format';
import { MONTHS_SHORT } from '../../data/goal-plan';
import { toGoal } from '../../data/goal-view';
import { ContributionDto, GoalDetailDto } from '../../data/goals.dto';
import { GoalsStore } from '../../data/goals-store';

/** Contributions listed under the advice; the card says how many there are in total. */
const RECENT_CONTRIBUTIONS = 5;

/** "1 ott 2025" */
function shortDate(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[(m ?? 1) - 1]} ${y}`;
}

const PENDING_TEXT = 'Serve la firma degli altri titolari del conto: la modifica vale quando avranno approvato.';

/**
 * 6.3 Dettaglio obiettivo — ring, tiles, projection scenarios, advice and contribution history of a goal.
 * The route carries only the goal UUID: its account comes from the household goals list (`GET /goals`), then the
 * detail and contributions load from `/accounts/{a}/goals/{id}`.
 */
@Component({
  selector: 'mu-goal-detail-page',
  imports: [
    RouterLink, TopAppBar, Page, Card, ProgressRing, ListIcon, Badge, StatGrid, StatTile, LineChart, List, ListItem,
    Callout, BottomActions, Button, IconButton, Menu, BottomSheet, ChipSet, EuroPipe,
  ],
  templateUrl: './goal-detail-page.html',
  styleUrl: './goal-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoalDetailPage {
  protected readonly store = inject(GoalsStore);
  private readonly session = inject(SessionService);
  private readonly nav = inject(NavigationHistory);

  /** Route param `:id` (goal UUID). */
  readonly id = input<string>();

  private readonly listed = computed(() => this.store.byId(this.id()));
  private readonly path = computed(() => {
    const g = this.listed();
    return g ? `/accounts/${g.accountId}/goals/${g.id}` : undefined;
  });
  private readonly detailRes = httpResource<GoalDetailDto>(() => {
    const path = this.path();
    return path ? api(path) : undefined;
  });
  private readonly contributionsRes = httpResource<ContributionDto[]>(() => {
    const path = this.path();
    return path ? api(`${path}/contributions`) : undefined;
  });

  protected readonly contributions = computed(() =>
    this.contributionsRes.hasValue() ? this.contributionsRes.value() : [],
  );

  protected readonly goal = computed(() => {
    const listed = this.listed();
    if (!listed) return undefined;
    const detail = this.detailRes.hasValue() ? this.detailRes.value() : null;
    const warnings = detail?.coherence.warnings ?? this.store.coherence(listed.accountId)?.warnings ?? [];
    return toGoal(detail ?? listed.dto, listed.account, warnings, this.contributions());
  });

  protected readonly canEdit = computed(() => {
    const g = this.goal();
    return !!g && this.session.can('goals.edit', g.accountId);
  });
  protected readonly color = computed(() => GOAL_TONE_COLOR[this.goal()?.tone ?? 'primary']);
  protected readonly progress = computed(() => {
    const g = this.goal();
    return g ? goalProgress(g) : 0;
  });
  protected readonly pct = computed(() => {
    const g = this.goal();
    return g ? formatGoalPct(g) : '';
  });
  protected readonly missing = computed(() => this.goal()?.dto.projection.missing ?? 0);
  /** "Ogni euro ha un solo obiettivo": how much of the account's patrimonio no goal has put aside yet. */
  protected readonly freeText = computed(() => {
    const g = this.goal();
    const detail = this.detailRes.hasValue() ? this.detailRes.value() : null;
    const free = (detail?.coherence ?? this.store.coherence(g?.accountId))?.freeWealth;
    if (!g || free == null) return '';
    return free > 0
      ? `Su «${g.account}» restano ${formatEuro(free)} non assegnati ad altri obiettivi: ogni euro ha un solo obiettivo.`
      : `Il patrimonio di «${g.account}» è già tutto assegnato agli obiettivi: ogni euro ha un solo obiettivo.`;
  });
  /** "6 mesi di spese: € 18.056. Rischio misura il fondo emergenza con questa stessa cifra." */
  protected readonly ruleTargetText = computed(() => {
    const g = this.goal();
    const months = g?.dto.targetMonths;
    if (!g || months == null) return '';
    const n = formatNumber(months, { decimals: Number.isInteger(months) ? 0 : 1 });
    return `${n} ${months === 1 ? 'mese' : 'mesi'} di spese medie (costi fissi e budget variabile): ${formatEuro(g.target)}. Rischio misura il fondo emergenza con la stessa cifra.`;
  });
  protected readonly projectionSub = computed(() => {
    const g = this.goal();
    if (!g) return '';
    const target = `obiettivo ${formatEuro(g.target)}`;
    return g.monthly > 0 ? `${formatEuro(g.monthly, { per: 'mese' })} · ${target}` : target;
  });

  protected readonly series = computed<LineSeries[]>(() =>
    (this.goal()?.scenarios ?? []).map((s, i) =>
      i === 0
        ? { values: s.values, color: s.color, area: true, endDot: true, label: s.label }
        : { values: s.values, color: s.color, width: 2, dashed: s.dashed ?? true, label: s.label },
    ),
  );
  protected readonly references = computed<ReferenceLine[]>(() => {
    const g = this.goal();
    return g ? [{ value: g.target, color: 'var(--mu-success)' }] : [];
  });
  /** Leaves room above the goal line for the end dot, as in the mockup (0 → 124px, goal → 10px). */
  protected readonly chartMax = computed(() => (this.goal()?.target ?? 0) * 1.035);

  protected readonly contributionsSub = computed(() => {
    const list = this.contributions();
    const last = list[0];
    const count = list.length === 1 ? '1 versamento' : `${list.length} versamenti`;
    return last ? `${count} · ultimo ${shortDate(last.day)}` : count;
  });
  protected readonly recentContributions = computed(() =>
    this.contributions()
      .slice(0, RECENT_CONTRIBUTIONS)
      .map((c) => ({
        id: c.id,
        label: c.note ?? (c.amount < 0 ? 'Prelievo' : 'Versamento'),
        date: shortDate(c.day),
        amount: formatEuro(c.amount, { signed: true, decimals: 'auto' }),
        tone: c.amount < 0 ? ('error' as const) : ('success' as const),
      })),
  );

  protected readonly menuItems: MenuItem<'archive' | 'delete'>[] = [
    { value: 'archive', label: 'Archivia obiettivo', icon: 'archive', danger: true },
    { value: 'delete', label: 'Elimina obiettivo', icon: 'delete', danger: true },
  ];

  protected readonly addOpen = signal(false);
  protected readonly archiveOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly addAmount = signal(100);
  protected readonly addOptions: ChipOption<number>[] = [50, 100, 180, 500].map((v) => ({ value: v, label: formatEuro(v) }));

  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly pendingText = signal<string | null>(null);

  protected openAdd(): void {
    this.actionError.set(null);
    this.addOpen.set(true);
  }

  protected async confirmAdd(): Promise<void> {
    const g = this.goal();
    if (!g || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const res = await this.store.addMoney(g.accountId, g.id, this.addAmount());
      this.pendingText.set(res.kind === 'pending' ? PENDING_TEXT : null);
      this.detailRes.reload();
      this.contributionsRes.reload();
      this.addOpen.set(false);
    } catch (err) {
      this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected onMenu(action: 'archive' | 'delete'): void {
    this.actionError.set(null);
    if (action === 'archive') this.archiveOpen.set(true);
    else this.deleteOpen.set(true);
  }

  protected async confirmDelete(): Promise<void> {
    const g = this.goal();
    if (!g || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      await this.store.remove(g.accountId, g.id);
      this.deleteOpen.set(false);
      this.nav.finish('/goals');
    } catch (err) {
      this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async confirmArchive(): Promise<void> {
    const g = this.goal();
    if (!g || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const res = await this.store.archive(g.accountId, g.id);
      this.archiveOpen.set(false);
      if (res.kind === 'pending') this.pendingText.set(PENDING_TEXT);
      else this.nav.finish('/goals');
    } catch (err) {
      this.actionError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
