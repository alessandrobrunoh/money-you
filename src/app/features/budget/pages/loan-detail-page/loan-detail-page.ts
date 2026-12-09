import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { DonutChart, Legend, ProgressRing, SegmentedProgress } from '../../../../shared/charts';
import { EuroPipe, PercentPipe, formatEuro } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { KeyValue } from '../../../../shared/ui/key-value/key-value';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { Slider } from '../../../../shared/ui/slider/slider';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { LoanDeleteSheet } from '../../components/loan-delete-sheet/loan-delete-sheet';
import { LoanSheet } from '../../components/loan-sheet/loan-sheet';
import { BudgetApi, loanResources } from '../../data/budget-api';
import { InstalmentDto } from '../../data/budget.dto';
import { formatShortDate } from '../../data/budget-format';
import { SUGGESTED_PREPAYMENT, prepaymentEffect } from '../../data/loans';

/** Pills drawn for the instalment progress (each pill = 2 instalments on a 60-month plan). */
const INSTALMENT_PILLS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface InstalmentRow {
  readonly key: number;
  readonly date: string;
  readonly capital: number;
  readonly interest: number;
  readonly total: number;
}

const toRow = (i: InstalmentDto): InstalmentRow => ({
  key: i.number,
  date: formatShortDate(i.dueDate),
  capital: i.principal,
  interest: i.interest,
  total: i.amount,
});

/** 5.3 Dettaglio prestito — residual debt, rates, interest split, prepayment and next instalments. */
@Component({
  selector: 'mu-loan-detail-page',
  imports: [
    Amount,
    BottomSheet,
    Button,
    Callout,
    Card,
    DonutChart,
    EuroPipe,
    IconButton,
    KeyValue,
    Legend,
    List,
    ListIcon,
    ListItem,
    LoanDeleteSheet,
    LoanSheet,
    Menu,
    Page,
    PercentPipe,
    ProgressRing,
    SectionHeader,
    SegmentedProgress,
    Slider,
    StatGrid,
    StatTile,
    TopAppBar,
  ],
  templateUrl: './loan-detail-page.html',
  styleUrl: './loan-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoanDetailPage {
  private readonly data = inject(BudgetApi);
  private readonly nav = inject(NavigationHistory);

  constructor() {
    // The list is only needed to fall back to the first loan when the route id is not a UUID; the recurring costs
    // let "Annulla" after a delete put back the linked fixed cost as it was.
    this.data.use('loans', 'recurring');
  }

  protected readonly canEdit = this.data.canEdit;

  // ---------- ⋮ menu: edit / delete ----------

  protected readonly menuItems: MenuItem<'edit' | 'delete'>[] = [
    { value: 'edit', label: 'Modifica', icon: 'edit' },
    { value: 'delete', label: 'Elimina prestito', icon: 'delete', danger: true },
  ];
  protected readonly editOpen = signal(false);
  protected readonly deleteOpen = signal(false);

  protected onMenu(action: 'edit' | 'delete'): void {
    if (action === 'edit') this.editOpen.set(true);
    else this.deleteOpen.set(true);
  }

  /** After a delete: back to the recurring costs, never leaving this page in history (no "back" to a missing loan). */
  protected leave(): void {
    this.nav.finish('/budget/recurring');
  }

  /** Route parameter `:id`: the loan UUID. */
  readonly id = input<string>();

  /** The route id, or the account's first loan when it is not a UUID (e.g. the screen index example). */
  private readonly loanId = computed(() => {
    const id = this.id();
    if (id && UUID.test(id)) return id;
    return this.data.loans()[0]?.id;
  });
  /** Full schedule, loaded only when "Tutte" is opened. */
  protected readonly showAll = signal(false);
  protected readonly res = loanResources(this.data.accountId, this.loanId, this.showAll);

  protected readonly dto = computed(() => (this.res.detail.hasValue() ? this.res.detail.value() : null));
  protected readonly loadError = computed(() => {
    if (this.res.detail.error()) return errorMessage(this.res.detail.error());
    if (this.data.loansLoaded() && !this.loanId()) return 'Nessun prestito su questo conto.';
    return '';
  });

  protected readonly loan = computed(() => {
    const d = this.dto();
    return {
      title: d?.title ?? 'Prestito',
      subtitle: d?.lender ?? '',
      principal: d?.principal ?? 0,
      residual: d?.residual ?? 0,
      instalment: d?.instalmentAmount ?? 0,
      tan: d?.tanPct ?? 0,
      taeg: d?.taegPct ?? 0,
      totalInstalments: d?.instalments ?? 0,
      paidInstalments: d?.paidInstalments ?? 0,
      lastInstalmentLabel: d?.lastDueDate ? formatShortDate(d.lastDueDate) : '—',
      interestPaid: d?.interestPaid ?? 0,
      interestRemaining: d?.interestRemaining ?? 0,
      interestTotal: d?.interestTotal ?? 0,
      paidPct: d?.paidPct ?? 0,
      warning: d?.warning ?? null,
      inFixedCosts: !!d?.recurringCostId,
    };
  });

  protected readonly pills = INSTALMENT_PILLS;
  protected readonly filledPills = computed(() => {
    const l = this.loan();
    return l.totalInstalments ? Math.round((l.paidInstalments / l.totalInstalments) * INSTALMENT_PILLS) : 0;
  });
  protected readonly interestSegments = computed(() => [
    { value: this.loan().interestPaid, color: 'var(--mu-outline)', label: 'Già pagati' },
    { value: this.loan().interestRemaining, color: 'var(--mu-tertiary)', label: 'Ancora da pagare' },
  ]);
  protected readonly interestLegend = computed(() => [
    { color: 'var(--mu-outline)', label: 'Già pagati', value: formatEuro(this.loan().interestPaid) },
    { color: 'var(--mu-tertiary)', label: 'Ancora da pagare', value: formatEuro(this.loan().interestRemaining) },
  ]);

  /** Next instalments from the detail, or every remaining one from the schedule when "Tutte" is on. */
  protected readonly instalments = computed<InstalmentRow[]>(() => {
    const next = this.dto()?.nextInstalments ?? [];
    if (this.showAll() && this.res.schedule.hasValue()) {
      const first = next[0]?.number ?? (this.dto()?.paidInstalments ?? 0) + 1;
      return this.res.schedule.value().instalments.filter((i) => i.number >= first).map(toRow);
    }
    return next.map(toRow);
  });
  protected readonly shapes: ShapeName[] = ['cookie', 'square', 'circle'];

  /** Suggested prepayment (client-side estimate, see `data/loans.ts`). */
  protected readonly suggestion = computed(() => {
    const l = this.loan();
    const amount = Math.min(SUGGESTED_PREPAYMENT, Math.floor(l.residual / 250) * 250);
    return { amount, ...prepaymentEffect(l.residual, l.instalment, l.tan, amount) };
  });

  // Prepayment simulator (bottom sheet opened by "Simula").
  protected readonly simOpen = signal(false);
  protected readonly prepay = linkedSignal(() => this.suggestion().amount);
  protected readonly prepayEffect = computed(() => {
    const l = this.loan();
    return prepaymentEffect(l.residual, l.instalment, l.tan, this.prepay());
  });
  protected readonly euroFormat = (v: number) => formatEuro(v);
}
