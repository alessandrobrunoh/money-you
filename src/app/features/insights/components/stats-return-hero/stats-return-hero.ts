import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LegendItem, Legend, LineChart, LineSeries } from '../../../../shared/charts';
import { PercentPipe, formatEuro } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Card } from '../../../../shared/ui/card/card';
import { StatsPeriodData } from '../../data/stats.models';

/**
 * 2.3 "Return Hero": market gain of the period (the server's `history.gain`), its % of the starting value, what was
 * paid in meanwhile and the "Valore vs Versato" line chart with its legend.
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
        [height]="110"
        [series]="series()"
        [labels]="data().axis"
        labelColor="color-mix(in srgb, var(--mu-on-primary-container) 67%, transparent)"
        [ariaLabel]="ariaLabel()"
      />
      <mu-legend orientation="horizontal" marker="line" textColor="var(--mu-on-primary-container)" [items]="legend" />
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
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatsReturnHero {
  readonly data = input.required<StatsPeriodData>();

  protected readonly series = computed<LineSeries[]>(() => [
    { values: this.data().value, area: true, endDot: true, label: 'Valore' },
    {
      values: this.data().paid,
      color: 'var(--mu-on-primary-container)',
      width: 2,
      dashed: true,
      opacity: 0.53,
      label: 'Versato',
    },
  ]);

  protected readonly ariaLabel = computed(() => {
    const d = this.data();
    const fmt = (v: number | undefined) => formatEuro(v ?? 0);
    return `${d.title}: valore da ${fmt(d.value[0])} a ${fmt(d.value[d.value.length - 1])}, versato da ${fmt(d.paid[0])} a ${fmt(d.paid[d.paid.length - 1])}`;
  });

  protected readonly legend: LegendItem[] = [
    { color: 'var(--mu-primary)', label: 'Valore' },
    { color: 'color-mix(in srgb, var(--mu-on-primary-container) 53%, transparent)', label: 'Versato' },
  ];
}
