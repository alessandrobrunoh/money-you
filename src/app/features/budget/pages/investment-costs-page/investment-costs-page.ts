import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { ChartSegment, StackedBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe, formatEuro, formatPercent } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { MuTextTone, MuTone } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { BudgetApi } from '../../data/budget-api';
import { RecurringCostDto } from '../../data/budget.dto';
import { FREQUENCY_LABEL, monthNameOf, shapeAt } from '../../data/budget-format';
import { futureValueOfMonthly } from '../../data/cost-simulator';

type CostBucketId = 'subscriptions' | 'taxes' | 'funds' | 'broker';

interface MonthlyCost {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  /** € per month. */
  readonly amount: number;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  readonly note?: string;
  readonly noteTone?: MuTextTone;
  /** Which KPI tile this cost rolls up into. */
  readonly bucket: CostBucketId;
}

interface CostBucket {
  readonly id: CostBucketId;
  readonly label: string;
  readonly color: string;
}

/** KPI tiles, in the order of the hero bar. */
const COST_BUCKETS: readonly CostBucket[] = [
  { id: 'subscriptions', label: 'Abbonamenti', color: 'var(--mu-primary)' },
  { id: 'taxes', label: 'Tasse accantonate', color: 'var(--mu-tertiary)' },
  { id: 'funds', label: 'Costi dei fondi', color: 'var(--mu-primary-light)' },
  { id: 'broker', label: 'Broker e cambio', color: 'var(--mu-amber)' },
];

/** The "what if you invested it" callout: years and gross yearly return. */
const CUT_YEARS = 20;
const CUT_RATE_PCT = 6;

const cents = (v: number) => formatEuro(v, { decimals: 2 });
const sumOf = (items: readonly MonthlyCost[]) => items.reduce((s, i) => s + i.amount, 0);

/** "rinnovo il 12 · mensile", "annuale · € 35,88". */
function recurringDetail(c: RecurringCostDto): string {
  if (c.frequency === 'monthly') return c.dueDay ? `rinnovo il ${c.dueDay} · mensile` : 'mensile';
  return `${FREQUENCY_LABEL[c.frequency].toLowerCase()} · ${cents(c.amount)}`;
}

function fromRecurring(c: RecurringCostDto, i: number, icon: string, bucket: CostBucketId): MonthlyCost {
  return {
    id: c.id,
    label: c.label,
    detail: recurringDetail(c),
    amount: c.monthlyEquivalent,
    icon,
    shape: shapeAt(i),
    tone: 'secondary',
    note: c.isEstimate ? 'stima' : undefined,
    bucket,
  };
}

/**
 * 5.5 Costi degli investimenti — "Costi mensili": investment-related recurring costs (`investmentRelated`), fund TER
 * and stamp duty (`/taxes`), as € per month, for the active account.
 */
@Component({
  selector: 'mu-investment-costs-page',
  imports: [
    Button,
    Callout,
    Card,
    EuroPipe,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Page,
    PercentPipe,
    RouterLink,
    SectionHeader,
    StackedBar,
    TopAppBar,
  ],
  templateUrl: './investment-costs-page.html',
  styleUrl: './investment-costs-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvestmentCostsPage {
  private readonly data = inject(BudgetApi);
  private readonly session = inject(SessionService);

  constructor() {
    this.data.use('recurring', 'taxes', 'budget');
  }

  protected readonly cents = cents;
  protected readonly loadError = computed(() => {
    const err = this.data.recurringError() ?? this.data.taxesError();
    return err ? errorMessage(err) : '';
  });

  protected readonly ctx = computed(() => ({
    monthName: monthNameOf(this.data.month),
    accountName: this.session.activeAccount()?.name ?? '',
    /** The active plan's monthly amount, to express costs as a share of it. */
    monthlyContribution: this.data.budget()?.planMonthlyAmount ?? 0,
    /** Stamp duty and fund costs as a share of the portfolio per year (%). */
    annualPortfolioPct: this.data.taxes()?.totals?.annualCostsPct ?? 0,
  }));

  protected readonly sections = computed(() => {
    const costs = this.data.recurring().filter((c) => c.active && c.investmentRelated);
    const taxes = this.data.taxes();

    const subscriptions = costs
      .filter((c) => c.costGroup === 'subscriptions')
      .map((c, i) => fromRecurring(c, i, 'subscriptions', 'subscriptions'));

    const investing: MonthlyCost[] = [];
    if (taxes && (taxes.fundCosts?.lines?.length ?? 0) > 0) {
      investing.push({
        id: 'ter',
        label: 'TER degli ETF',
        detail: `${formatPercent(taxes.fundCosts.weightedTerPct, { decimals: 2 })} in media sui fondi · stima annua / 12`,
        amount: taxes.fundCosts.amount / 12,
        icon: 'percent',
        shape: 'circle',
        tone: 'secondary',
        note: 'maturato',
        bucket: 'funds',
      });
    }
    costs
      .filter((c) => c.costGroup !== 'subscriptions' && c.costGroup !== 'taxes')
      .forEach((c, i) => investing.push(fromRecurring(c, i + investing.length, 'shopping_cart', 'broker')));

    const taxItems: MonthlyCost[] = [];
    if (taxes) {
      taxItems.push({
        id: 'bollo',
        label: 'Imposta di bollo',
        detail: `${formatPercent(taxes.stampDuty?.ratePct ?? 0.2, { decimals: 2 })} sul valore · stima annua / 12`,
        amount: (taxes.stampDuty?.amount ?? 0) / 12,
        icon: 'receipt_long',
        shape: 'circle',
        tone: 'secondary',
        bucket: 'taxes',
      });
      taxItems.push({
        id: 'plusvalenze',
        label: 'Accantonamento plusvalenze',
        detail: `imposte sui guadagni realizzati nel ${taxes.year}`,
        amount: (taxes.realized?.totalTax ?? 0) / 12,
        icon: 'savings',
        shape: 'square',
        tone: 'secondary',
        note: 'fondo tasse',
        bucket: 'taxes',
      });
    }
    costs
      .filter((c) => c.costGroup === 'taxes')
      .forEach((c, i) => taxItems.push(fromRecurring(c, i + taxItems.length, 'account_balance', 'taxes')));

    return [
      { id: 'subscriptions', title: 'Abbonamenti', items: subscriptions },
      { id: 'investing', title: 'Costi di investimento', items: investing },
      { id: 'taxes', title: 'Tasse', items: taxItems },
    ]
      .filter((s) => s.items.length > 0)
      .map((s) => ({ ...s, total: sumOf(s.items) }));
  });
  private readonly allItems = computed(() => this.sections().flatMap((s) => s.items));

  protected readonly total = computed(() => sumOf(this.allItems()));
  protected readonly yearly = computed(() => this.total() * 12);
  protected readonly contributionPct = computed(() => {
    const monthly = this.ctx().monthlyContribution;
    return monthly > 0 ? (this.total() / monthly) * 100 : null;
  });

  protected readonly buckets = computed<(CostBucket & { amount: number })[]>(() =>
    COST_BUCKETS.map((b) => ({ ...b, amount: sumOf(this.allItems().filter((i) => i.bucket === b.id)) })),
  );
  protected readonly segments = computed<ChartSegment[]>(() =>
    this.buckets().map((b) => ({ value: b.amount, color: b.color, label: b.label })),
  );

  /** Investment-related subscriptions, and what they would be worth invested instead (client-side projection). */
  protected readonly subscriptionsCut = computed(() => {
    const monthly = this.buckets().find((b) => b.id === 'subscriptions')?.amount ?? 0;
    if (monthly <= 0) return null;
    const gain = Math.round(futureValueOfMonthly(monthly, CUT_RATE_PCT, CUT_YEARS * 12) / 100) * 100;
    return { monthly, gain, years: CUT_YEARS, ratePct: CUT_RATE_PCT };
  });
}
