import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, signal } from '@angular/core';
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
import { DEFAULT_LOAN_ID, LOANS, nextInstalments, prepaymentEffect } from '../../data/loans.mock';

/** Pills drawn for the instalment progress (each pill = 2 instalments on a 60-month plan). */
const INSTALMENT_PILLS = 30;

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
  /** Route parameter `:id`. */
  readonly id = input<string>();

  protected readonly loan = computed(() => LOANS[this.id() ?? DEFAULT_LOAN_ID] ?? LOANS[DEFAULT_LOAN_ID]);
  protected readonly paidPct = computed(() => {
    const l = this.loan();
    return ((l.principal - l.residual) / l.principal) * 100;
  });
  protected readonly pills = INSTALMENT_PILLS;
  protected readonly filledPills = computed(() => {
    const l = this.loan();
    return Math.round((l.paidInstalments / l.totalInstalments) * INSTALMENT_PILLS);
  });
  protected readonly interestTotal = computed(() => this.loan().interestPaid + this.loan().interestRemaining);
  protected readonly interestSegments = computed(() => [
    { value: this.loan().interestPaid, color: 'var(--mu-outline)', label: 'Già pagati' },
    { value: this.loan().interestRemaining, color: 'var(--mu-tertiary)', label: 'Ancora da pagare' },
  ]);
  protected readonly interestLegend = computed(() => [
    { color: 'var(--mu-outline)', label: 'Già pagati', value: formatEuro(this.loan().interestPaid) },
    { color: 'var(--mu-tertiary)', label: 'Ancora da pagare', value: formatEuro(this.loan().interestRemaining) },
  ]);
  protected readonly instalments = computed(() => nextInstalments(this.loan()));
  protected readonly shapes: ShapeName[] = ['cookie', 'square', 'circle'];

  // Prepayment simulator (bottom sheet opened by "Simula").
  protected readonly simOpen = signal(false);
  protected readonly prepay = linkedSignal(() => this.loan().prepayment.amount);
  /**
   * Amortisation result, calibrated so the agent's suggested amount gives exactly the saving quoted
   * in the callout (the bank's figure includes fees the simple French model ignores).
   */
  protected readonly prepayEffect = computed(() => {
    const loan = this.loan();
    const raw = prepaymentEffect(loan, this.prepay());
    const reference = prepaymentEffect(loan, loan.prepayment.amount).savedInterest;
    const k = reference > 0 ? loan.prepayment.savedInterest / reference : 1;
    return { savedInterest: Math.round(raw.savedInterest * k), monthsEarlier: raw.monthsEarlier };
  });
  protected readonly euroFormat = (v: number) => formatEuro(v);
}
