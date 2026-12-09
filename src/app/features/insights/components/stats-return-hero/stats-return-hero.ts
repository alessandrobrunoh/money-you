import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LegendItem, Legend, LineChart, LineSeries } from '../../../../shared/charts';
import { PercentPipe, amountsHidden, formatEuro } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Card } from '../../../../shared/ui/card/card';
import { StatsPeriodData } from '../../data/stats.models';

/** Text on the primary card, softened (axis labels, the "Versato" line). */
const SOFT_TEXT = 'color-mix(in srgb, var(--mu-on-primary-container) 67%, transparent)';
const PAID_COLOR = 'var(--mu-on-primary-container)';

/**
 * 2.3 "Return Hero": market gain of the period (the server's `history.gain`), its % of the starting value, what was
 * paid in meanwhile and the "Valore vs Versato" line chart with its legend. The chart is explorable (hover, drag or
 * ←/→ show the day's value and paid-in), with a compact euro axis that disappears while amounts are hidden.
 */
@Component({
  selector: 'mu-stats-return-hero',
  imports: [Card, Amount, Badge, LineChart, Legend, PercentPipe],
  template: `
    <mu-card tone="primary" [radius]="36" [padding]="22" [gap]="10">
      <span class="title">{{ data().title }}</span>
      <div class="value">
        <mu-amount [value]="data().gain" size="l" signed />
        <mu-badge [tone]="data().pct < 0 ? 'error' : 'success'" filled [radius]="10">
          {{ data().pct | pct: { signed: true } }}
        </mu-badge>
      </div>
      <span class="sub">{{ data().sub }}</span>
      <span class="sub">{{ data().paidLine }}</span>
      <mu-line-chart
        class="chart"
        [height]="130"
        [series]="series()"
        [xTicks]="data().ticks"
        [yTicks]="hidden() ? 0 : 3"
        gridColor="var(--mu-tint-track)"
        [labelColor]="softText"
        dotRing="var(--mu-primary-container)"
        [tooltipTitles]="data().days"
        [valueFormat]="euro"
        [axisFormat]="euroCompact"
        [loading]="data().loading"
        [emptyText]="data().error ? 'Andamento non disponibile' : 'Nessun dato per questo periodo'"
        [ariaLabel]="ariaLabel()"
      />
      <mu-legend orientation="horizontal" textColor="var(--mu-on-primary-container)" [items]="legend" />
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
    .title {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 0.1px;
    }
    .value {
      display: flex;
      align-items: flex-end;
      gap: 10px;
    }
    .sub {
      font-size: 12px;
      letter-spacing: 0.3px;
    }
    .chart {
      margin-top: 22px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatsReturnHero {
  readonly data = input.required<StatsPeriodData>();

  protected readonly softText = SOFT_TEXT;
  protected readonly hidden = computed(() => amountsHidden());
  protected readonly euro = (v: number) => formatEuro(v);
  protected readonly euroCompact = (v: number) => formatEuro(v, { compact: true });

  protected readonly series = computed<LineSeries[]>(() => [
    { values: this.data().value, area: true, endDot: true, label: 'Valore' },
    { values: this.data().paid, color: PAID_COLOR, width: 2, dashed: true, opacity: 0.53, label: 'Versato' },
  ]);

  /** Range and extremes of both lines, with dates; the chart adds how to explore it. */
  protected readonly ariaLabel = computed(() => {
    const d = this.data();
    if (d.loading) return `${d.title}: grafico in caricamento`;
    if (!d.value.length) return `${d.title}: nessun dato`;
    const fmt = (v: number | undefined) => formatEuro(v ?? 0);
    return (
      `${d.title}: valore da ${fmt(d.value[0])} a ${fmt(d.value[d.value.length - 1])}, ` +
      `minimo ${fmt(Math.min(...d.value))}, massimo ${fmt(Math.max(...d.value))}; ` +
      `versato da ${fmt(d.paid[0])} a ${fmt(d.paid[d.paid.length - 1])}. Usa le frecce sinistra e destra per leggere i singoli giorni`
    );
  });

  protected readonly legend: LegendItem[] = [
    { color: 'var(--mu-primary)', label: 'Valore', marker: 'line' },
    { color: PAID_COLOR, label: 'Versato', marker: 'dash' },
  ];
}
