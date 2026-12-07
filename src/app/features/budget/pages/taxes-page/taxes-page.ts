import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ChartSegment, DonutChart, StackedBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe, formatEuro, formatPercent } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { BudgetApi } from '../../data/budget-api';
import { GainLineDto, TaxRegime } from '../../data/budget.dto';

/** A tax due if everything were sold today (5.4 hero breakdown). */
interface TaxLine {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly tax: number;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  /** Colour of this line's slice in the hero bar (none = not shown). */
  readonly barColor?: string;
}

interface AnnualCost {
  readonly id: string;
  readonly label: string;
  readonly amount: number;
  readonly color: string;
}

const REGIME_LOOK: Record<TaxRegime, { icon: string; shape: ShapeName; tone: MuTone; barColor: string }> = {
  standard: { icon: 'public', shape: 'circle', tone: 'tertiary', barColor: 'var(--mu-tertiary)' },
  government_bond: { icon: 'account_balance', shape: 'gem', tone: 'primary', barColor: 'var(--mu-primary)' },
  crypto: { icon: 'currency_bitcoin', shape: 'square', tone: 'warning', barColor: 'var(--mu-amber)' },
};

/** Funds at or above this TER (%) are worth comparing with cheaper equivalents. */
const EXPENSIVE_TER_PCT = 0.5;

function gainDetail(l: GainLineDto): string {
  const rate = `aliquota ${formatPercent(l.ratePct, { decimals: l.ratePct % 1 ? 1 : 0 })}`;
  const tail = l.regime === 'crypto' ? ', senza franchigia' : '';
  if (l.net <= 0) return `minusvalenza ${formatEuro(-l.net)} · ${rate}${tail}`;
  return `guadagno ${formatEuro(l.net)} · ${rate}${tail}`;
}

/** 5.4 Tasse e costi — estimated taxes if selling today, yearly costs, tax return documents. */
@Component({
  selector: 'mu-taxes-page',
  imports: [
    Button,
    Callout,
    Card,
    DonutChart,
    ErrorState,
    EuroPipe,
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
  templateUrl: './taxes-page.html',
  styleUrl: './taxes-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxesPage {
  protected readonly data = inject(BudgetApi);

  constructor() {
    this.data.use('taxes');
  }

  private readonly report = this.data.taxes;
  protected readonly year = computed(() => this.report()?.year ?? this.data.year);

  /** Losses that can still offset gains: carried forward by the server when available, else this year's net losses. */
  private readonly lossesToOffset = computed(() => {
    const r = this.report();
    if (!r) return 0;
    if (typeof r.lossesCarriedForward === 'number') return r.lossesCarriedForward;
    return (r.realized?.lines ?? []).reduce((s, l) => s + Math.max(0, -l.net), 0);
  });

  protected readonly taxLines = computed<TaxLine[]>(() => {
    const lines: TaxLine[] = (this.report()?.unrealized?.lines ?? []).map((l) => {
      const look = REGIME_LOOK[l.regime] ?? REGIME_LOOK.standard;
      return { id: l.regime, label: l.label, detail: gainDetail(l), tax: l.tax, ...look };
    });
    const losses = this.lossesToOffset();
    lines.push({
      id: 'minus',
      label: 'Minusvalenze da compensare',
      detail: losses > 0 ? `${formatEuro(losses)} da usare sui guadagni futuri` : 'nessuna',
      tax: 0,
      icon: 'do_not_disturb_on',
      shape: 'flower',
      tone: 'secondary',
    });
    return lines;
  });

  protected readonly totalTax = computed(() => this.report()?.unrealized?.totalTax ?? 0);
  protected readonly taxSegments = computed<ChartSegment[]>(() =>
    this.taxLines()
      .filter((l) => l.barColor && l.tax > 0)
      .map((l) => ({ value: l.tax, color: l.barColor!, label: l.label })),
  );

  protected readonly annualCosts = computed<AnnualCost[]>(() => {
    const r = this.report();
    const rate = formatPercent(r?.stampDuty?.ratePct ?? 0.2, { decimals: 1 });
    const costs: AnnualCost[] = [
      { id: 'ter', label: 'Costi ETF (TER)', amount: r?.fundCosts?.amount ?? 0, color: 'var(--mu-primary)' },
      { id: 'ivafe', label: `Bollo / IVAFE ${rate}`, amount: r?.stampDuty?.securities ?? 0, color: 'var(--mu-primary-light)' },
      { id: 'bollo-crypto', label: `Bollo crypto ${rate}`, amount: r?.stampDuty?.crypto ?? 0, color: 'var(--mu-amber)' },
    ];
    const bank = r?.stampDuty?.bankAccounts ?? 0;
    if (bank > 0) costs.push({ id: 'bollo-cc', label: 'Bollo conti correnti', amount: bank, color: 'var(--mu-secondary)' });
    return costs;
  });
  protected readonly annualTotal = computed(() => this.annualCosts().reduce((s, c) => s + c.amount, 0));
  protected readonly annualSegments = computed<ChartSegment[]>(() =>
    this.annualCosts().map((c) => ({ value: c.amount, color: c.color, label: c.label })),
  );
  protected readonly annualCostsPct = computed(() => this.report()?.totals?.annualCostsPct ?? 0);

  /** The most expensive fund, when its TER is worth a comparison. */
  private readonly costliestFund = computed(() => {
    const lines = this.report()?.fundCosts?.lines ?? [];
    const top = lines.reduce<(typeof lines)[number] | null>((a, l) => (!a || l.terPct > a.terPct ? l : a), null);
    return top && top.terPct >= EXPENSIVE_TER_PCT ? top : null;
  });
  protected readonly suggestion = computed(() => {
    const top = this.costliestFund();
    if (!top) return '';
    return `${top.name} costa ${formatPercent(top.terPct, { decimals: 2 })} l'anno, il TER più alto del portafoglio. Vuoi un confronto con ETF simili più economici?`;
  });
  /** The question the chat opens with (prefilled, not sent). */
  protected readonly agentQuestion = computed(() => {
    const top = this.costliestFund();
    if (!top) return '';
    return `${top.name} ha un TER del ${formatPercent(top.terPct, { decimals: 2 })}: ci sono ETF simili più economici?`;
  });

  protected readonly documents = computed(() => {
    const realized = (this.report()?.realized?.lines ?? []).reduce((s, l) => s + l.net, 0);
    return [
      { id: 'rw', label: 'Quadro RW', detail: 'Broker esteri e crypto da dichiarare', icon: 'description', shape: 'circle' as ShapeName },
      {
        id: 'rt',
        label: 'Quadro RT',
        detail: `Guadagni realizzati nel ${this.year()}: ${formatEuro(realized)}`,
        icon: 'receipt_long',
        shape: 'square' as ShapeName,
      },
    ];
  });

  protected readonly disclaimer = computed(
    () => (this.report()?.notes ?? []).join(' ') || 'Stime indicative sulle regole italiane. Non sostituiscono un commercialista.',
  );

  protected readonly showSuggestion = signal(true);

  /** Small yearly amounts: whole euros or cents, never one decimal. */
  protected oneDecimal(v: number): string {
    return formatEuro(v, { decimals: 'auto' });
  }

  // The accountant report has no export endpoint yet (`/accounts/{id}/taxes/export`): the row says "in arrivo"
  // instead of pretending to export.
}
