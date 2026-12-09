import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { BarChart, BarList, HeatTileColors, HeatTiles, ProgressRing, returnHeatScale } from '../../../../shared/charts';
import { PortfolioStore, formatAdherence } from '../../../../core/data/portfolio-store';
import { formatEuro, formatPercent, formatPoints } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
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
import { StatsApi } from '../../data/stats-api';
import { STATS_GLOSSARY, STATS_PERIOD_OPTIONS, StatsPeriod } from '../../data/stats.models';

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
    Button,
    Callout,
  ],
  providers: [StatsApi],
  templateUrl: './stats-page.html',
  styleUrl: './stats-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatsPage {
  private readonly portfolio = inject(PortfolioStore);
  private readonly stats = inject(StatsApi);

  protected readonly periodOptions = STATS_PERIOD_OPTIONS;
  protected readonly period = signal<StatsPeriod>('1a');
  protected readonly current = computed(() => this.stats.period(this.period()));
  /** Euro amounts in chart tooltips: masked while "Nascondi importi" is on. */
  protected readonly euro = (v: number) => formatEuro(v);

  protected selectPeriod(p: StatsPeriod): void {
    this.stats.select(p);
    this.period.set(p);
  }

  protected retry(): void {
    this.stats.reload(this.period());
  }
  /** KPI tiles of the selected period, two per row. */
  protected readonly kpiRows = computed(() => pairs(this.current().kpis));

  protected readonly deposits = this.stats.deposits;
  protected readonly adherence = this.portfolio.adherence;
  /** The server's value with its decimal, as on Home ("94,2"). */
  protected readonly adherenceValue = computed(() =>
    this.portfolio.summary()?.activePlan ? formatAdherence(this.adherence()) : '—',
  );

  protected readonly glossary = STATS_GLOSSARY;
  protected readonly showGlossary = signal(false);
  /** Months without data are drawn as empty tiles, not as a 0% month. */
  protected readonly heatScale = (v: number): HeatTileColors =>
    Number.isNaN(v)
      ? { background: 'var(--mu-surface-container)', color: 'var(--mu-on-surface-variant)' }
      : returnHeatScale(v);
  /** Phones share; elsewhere the text is copied, and the button says so. */
  protected readonly shareLabel = typeof navigator !== 'undefined' && 'share' in navigator ? 'Condividi statistiche' : 'Copia statistiche';
  protected readonly adherenceText = computed(() => {
    const off = this.portfolio.outOfTarget();
    if (!this.portfolio.summary()?.activePlan) return 'Nessun piano attivo: crea un piano per misurare quanto lo segui.';
    if (!off.length) return 'Tutte le categorie sono entro la tolleranza del piano.';
    const list = off
      .map((c) => `${c.label} ${formatPercent(c.actualPct)} (target ${formatPercent(c.targetPct)}, ${formatPoints(c.deviationPts ?? 0)})`)
      .join(', ');
    return `Il punteggio scende quando una categoria esce dal target: ora ${list}.`;
  });
  protected readonly riskRows = computed(() => pairs(this.stats.riskKpis()));

  protected readonly yearOptions = this.stats.yearOptions;
  /** Newest year with data; the user can pick another. */
  protected readonly year = linkedSignal(() => this.yearOptions()[0]?.value ?? String(new Date().getFullYear()));
  protected readonly monthlyReturns = computed(() => this.stats.monthlyByYear().get(this.year()) ?? []);

  protected readonly grossToNet = this.stats.grossToNet;
  protected readonly income = this.stats.income;
  protected readonly contributions = this.stats.contributions;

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
