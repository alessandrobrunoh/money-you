import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BarChart, BarList, HeatTiles, ProgressRing } from '../../../../shared/charts';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { ButtonGroup } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Select } from '../../../../shared/ui/select/select';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { StatsReturnHero } from '../../components/stats-return-hero/stats-return-hero';
import {
  STATS_CONTRIBUTIONS,
  STATS_DEPOSITS,
  STATS_GROSS_TO_NET,
  STATS_MONTHLY_RETURNS,
  STATS_PERIOD_OPTIONS,
  STATS_PERIODS,
  STATS_RISK_KPIS,
  STATS_YEAR_OPTIONS,
  StatsPeriod,
} from '../../data/stats.mock';

const pairs = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / 2) }, (_, i) => items.slice(i * 2, i * 2 + 2));

/** 2.3 Statistiche — returns, risk KPIs, deposits, plan adherence, costs and contributions. */
@Component({
  selector: 'mu-stats-page',
  imports: [
    TopAppBar,
    IconButton,
    Page,
    ButtonGroup,
    StatsReturnHero,
    StatGrid,
    StatTile,
    Card,
    BarChart,
    ProgressRing,
    SectionHeader,
    Select,
    HeatTiles,
    BarList,
    Callout,
  ],
  templateUrl: './stats-page.html',
  styleUrl: './stats-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatsPage {
  private readonly portfolio = inject(PortfolioStore);

  protected readonly periodOptions = STATS_PERIOD_OPTIONS;
  protected readonly period = signal<StatsPeriod>('1a');
  protected readonly current = computed(() => STATS_PERIODS[this.period()]);
  /** KPI tiles of the selected period, two per row. */
  protected readonly kpiRows = computed(() => pairs(this.current().kpis));

  protected readonly deposits = STATS_DEPOSITS;
  protected readonly adherence = this.portfolio.adherence;
  protected readonly riskRows = pairs(STATS_RISK_KPIS);

  protected readonly yearOptions = STATS_YEAR_OPTIONS;
  protected readonly year = signal('2025');
  protected readonly monthlyReturns = computed(() => STATS_MONTHLY_RETURNS[this.year()] ?? []);

  protected readonly grossToNet = STATS_GROSS_TO_NET;
  protected readonly contributions = STATS_CONTRIBUTIONS;

  protected readonly shareStatus = signal('');

  protected async share(): Promise<void> {
    const d = this.current();
    const text = `${d.title}: ${d.kpis[0].label} ${d.kpis[0].value}, volatilità ${d.kpis[1].value}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Statistiche', text });
      else await navigator.clipboard?.writeText(text);
      this.shareStatus.set('Statistiche copiate');
    } catch {
      /* share sheet dismissed */
    }
  }
}
