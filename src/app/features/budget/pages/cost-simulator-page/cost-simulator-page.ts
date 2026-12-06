import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Legend, LegendItem, LineChart, LineSeries } from '../../../../shared/charts';
import { EuroPipe, formatEuro, formatPercent } from '../../../../shared/format';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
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
import {
  INCLUDED_COSTS,
  SCENARIOS,
  SIM_DEFAULTS,
  SimInputs,
  parseItNumber,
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

const defaultIncluded = () => new Set(INCLUDED_COSTS.map((c) => c.id));
const defaultActive = () => new Set(SCENARIOS.filter((s) => s.on).map((s) => s.id));

/** 5.6 Simulatore costi — 20-year gross vs net projection; costs and scenarios recompute it live. */
@Component({
  selector: 'mu-cost-simulator-page',
  imports: [
    BottomActions,
    Button,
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
    RouterLink,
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
  protected readonly costs = INCLUDED_COSTS;
  protected readonly scenarios = SCENARIOS;

  /** Raw text of the four input fields. */
  protected readonly fields = {
    initial: signal(FIELD_TEXT.initial(SIM_DEFAULTS.initial)),
    monthly: signal(FIELD_TEXT.monthly(SIM_DEFAULTS.monthly)),
    rate: signal(FIELD_TEXT.rate(SIM_DEFAULTS.rate)),
    years: signal(FIELD_TEXT.years(SIM_DEFAULTS.years)),
  };

  protected readonly included = signal<ReadonlySet<string>>(defaultIncluded());
  protected readonly active = signal<ReadonlySet<string>>(defaultActive());

  protected readonly inputs = computed<SimInputs>(() => {
    const read = (key: keyof SimInputs) => {
      const parsed = parseItNumber(this.fields[key]());
      const [min, max] = FIELD_LIMITS[key];
      return parsed === null ? SIM_DEFAULTS[key] : clamp(parsed, min, max);
    };
    return { initial: read('initial'), monthly: read('monthly'), rate: read('rate'), years: Math.round(read('years')) };
  });

  protected readonly result = computed(() => simulate(this.inputs(), this.included(), this.active()));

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
    return subs === null ? 'abbonamenti esclusi dal calcolo' : `di cui ${formatEuro(subs)} solo abbonamenti`;
  });

  protected scenarioGainLabel(id: string): string {
    const gain = this.result().scenarioGains[id];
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
    for (const key of Object.keys(this.fields) as (keyof SimInputs)[]) {
      this.fields[key].set(FIELD_TEXT[key](SIM_DEFAULTS[key]));
    }
    this.included.set(defaultIncluded());
    this.active.set(defaultActive());
  }
}

function toggle(set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}
