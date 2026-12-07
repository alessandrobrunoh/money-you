import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { Legend, LegendItem, LineChart, LineSeries } from '../../../../shared/charts';
import { EuroPipe, formatEuro, formatPercent } from '../../../../shared/format';
import { Card } from '../../../../shared/ui/card/card';
import { Checkbox } from '../../../../shared/ui/checkbox/checkbox';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { BudgetApi } from '../../data/budget-api';
import { parseItNumber } from '../../data/budget-format';
import {
  CostParams,
  DEFAULT_RATE_PCT,
  DEFAULT_YEARS,
  REAL_VALUES_LABEL,
  SimInputs,
  includedCosts,
  scenariosFor,
  simulate,
} from '../../data/cost-simulator';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Display text of each input field, formatted like the mockup. */
const FIELD_TEXT = {
  initial: (v: number) => formatEuro(v),
  monthly: (v: number) => formatEuro(v),
  rate: (v: number) => `${formatPercent(v)} / anno`,
  years: (v: number) => `${v} ${v === 1 ? 'anno' : 'anni'}`,
} satisfies Record<keyof SimInputs, (v: number) => string>;

const FIELD_LIMITS: Record<keyof SimInputs, [number, number]> = {
  initial: [0, 10_000_000],
  monthly: [0, 100_000],
  rate: [-10, 20],
  years: [1, 50],
};

/**
 * 5.6 Simulatore costi — gross vs net projection; costs and scenarios recompute it live. The projection runs
 * client-side (no simulator endpoint) from the account's API data: see `data/cost-simulator.ts`.
 */
@Component({
  selector: 'mu-cost-simulator-page',
  imports: [
    Card,
    Checkbox,
    EuroPipe,
    IconButton,
    Legend,
    LineChart,
    List,
    ListIcon,
    ListItem,
    Page,
    SectionHeader,
    Switch,
    TextField,
    TopAppBar,
  ],
  templateUrl: './cost-simulator-page.html',
  styleUrl: './cost-simulator-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CostSimulatorPage {
  private readonly data = inject(BudgetApi);
  private readonly portfolio = inject(PortfolioStore);

  constructor() {
    this.data.use('recurring', 'taxes', 'budget');
  }

  /** Starting point from the API: portfolio value and the active plan's monthly amount. */
  private readonly defaults = computed<SimInputs>(() => {
    const budget = this.data.budget();
    const plan = budget?.planMonthlyAmount ?? 0;
    return {
      initial: Math.round(this.portfolio.totalValue()),
      monthly: plan > 0 ? plan : Math.max(0, Math.round(budget?.availableForPlan ?? 0)),
      rate: DEFAULT_RATE_PCT,
      years: DEFAULT_YEARS,
    };
  });

  private readonly params = computed<CostParams>(() => {
    const taxes = this.data.taxes();
    const costs = this.data.recurring().filter((c) => c.active && c.investmentRelated);
    const portfolioValue = taxes?.totals?.portfolioValue ?? 0;
    const fundLines = taxes?.fundCosts?.lines ?? [];
    const top = fundLines.reduce<(typeof fundLines)[number] | null>((a, l) => (!a || l.terPct > a.terPct ? l : a), null);
    const monthlyOf = (pred: (group: string) => boolean) =>
      costs.filter((c) => pred(c.costGroup)).reduce((s, c) => s + c.monthlyEquivalent, 0);
    return {
      terPct: portfolioValue > 0 ? ((taxes?.fundCosts?.amount ?? 0) / portfolioValue) * 100 : 0,
      stampPct: taxes?.stampDuty?.ratePct ?? 0.2,
      brokerMonthly: monthlyOf((g) => g !== 'subscriptions' && g !== 'taxes'),
      subsMonthly: monthlyOf((g) => g === 'subscriptions'),
      topFund: top ? { name: top.name, terPct: top.terPct, value: top.value } : null,
      portfolioValue,
      cash: this.portfolio.holdings().filter((h) => h.kind === 'cash').reduce((s, h) => s + h.value, 0),
    };
  });

  protected readonly costs = computed(() => includedCosts(this.params()));
  protected readonly scenarios = computed(() => scenariosFor(this.params()));
  private readonly costIds = computed(() => this.costs().map((c) => c.id).join(','));
  private readonly scenarioIds = computed(() => this.scenarios().map((s) => `${s.id}:${s.on}`).join(','));

  /** Raw text of the four input fields (reset when the API defaults change). */
  protected readonly fields = {
    initial: linkedSignal(() => FIELD_TEXT.initial(this.defaults().initial)),
    monthly: linkedSignal(() => FIELD_TEXT.monthly(this.defaults().monthly)),
    rate: linkedSignal(() => FIELD_TEXT.rate(this.defaults().rate)),
    years: linkedSignal(() => FIELD_TEXT.years(this.defaults().years)),
  };

  protected readonly included = linkedSignal<string, ReadonlySet<string>>({
    source: this.costIds,
    computation: () => new Set(this.costs().map((c) => c.id)),
  });
  protected readonly active = linkedSignal<string, ReadonlySet<string>>({
    source: this.scenarioIds,
    computation: () => new Set(this.scenarios().filter((s) => s.on).map((s) => s.id)),
  });

  protected readonly inputs = computed<SimInputs>(() => {
    const d = this.defaults();
    const read = (key: keyof SimInputs) => {
      const parsed = parseItNumber(this.fields[key]());
      const [min, max] = FIELD_LIMITS[key];
      return parsed === null ? d[key] : clamp(parsed, min, max);
    };
    return { initial: read('initial'), monthly: read('monthly'), rate: read('rate'), years: Math.round(read('years')) };
  });

  /** Off by default: nominal euros, so inflation never looks like a cost. */
  protected readonly real = signal(false);
  protected readonly realLabel = REAL_VALUES_LABEL;

  protected readonly result = computed(() =>
    simulate(this.inputs(), this.params(), this.scenarios(), this.included(), this.active(), this.real()),
  );

  protected readonly series = computed<LineSeries[]>(() => [
    { values: this.result().grossSeries, area: true, endDot: true, label: 'Lordo' },
    { values: this.result().netSeries, color: 'var(--mu-tertiary)', width: 2, dashed: true, label: 'Netto' },
  ]);
  protected readonly legend: LegendItem[] = [
    { color: 'var(--mu-primary)', label: 'Lordo' },
    { color: 'var(--mu-tertiary)', label: 'Netto' },
  ];

  protected readonly subscriptionsNote = computed(() => {
    const subs = this.result().subscriptionsLoss;
    if (subs === null) return this.params().subsMonthly > 0 ? 'abbonamenti esclusi dal calcolo' : 'nessun abbonamento';
    return `di cui ${formatEuro(subs)} solo abbonamenti`;
  });

  protected scenarioGainLabel(id: string): string {
    const gain = this.result().scenarioGains[id] ?? 0;
    return gain > 0 ? formatEuro(gain, { signed: true }) : '—';
  }

  protected setIncluded(id: string, on: boolean): void {
    this.included.update((set) => toggle(set, id, on));
  }

  protected setActive(id: string, on: boolean): void {
    this.active.update((set) => toggle(set, id, on));
  }

  /** Re-formats a field from its parsed value when it loses focus. */
  protected normalize(key: keyof SimInputs): void {
    this.fields[key].set(FIELD_TEXT[key](this.inputs()[key]));
  }

  protected reset(): void {
    const d = this.defaults();
    for (const key of Object.keys(this.fields) as (keyof SimInputs)[]) {
      this.fields[key].set(FIELD_TEXT[key](d[key]));
    }
    this.included.set(new Set(this.costs().map((c) => c.id)));
    this.active.set(new Set(this.scenarios().filter((s) => s.on).map((s) => s.id)));
    this.real.set(false);
  }
}

function toggle(set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}
