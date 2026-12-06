import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BarList, Funnel, Heatmap, Legend, ProgressRing } from '../../../../shared/charts';
import { EuroPipe, formatNumber } from '../../../../shared/format';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Card } from '../../../../shared/ui/card/card';
import { Page } from '../../../../shared/ui/page/page';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentApi, valueOr } from '../../data/agent-api';
import type { ActivityRange } from '../../data/agent.models';
import { ACTIVITY_HOURS, ACTIVITY_LEGEND, activityStart, toActivity } from '../../data/agent-view';

/** 7.3 Attività dell'agente — wakes, filtering funnel, runs per automation, AI cost. */
@Component({
  selector: 'mu-agent-activity-page',
  imports: [TopAppBar, Page, ButtonGroup, StatGrid, StatTile, Card, Heatmap, Legend, Funnel, BarList, ProgressRing, EuroPipe],
  templateUrl: './agent-activity-page.html',
  styleUrl: './agent-activity-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentActivityPage {
  private readonly agent = inject(AgentApi);

  protected readonly ranges: ButtonGroupOption<ActivityRange>[] = [
    { value: 'day', label: 'Giorno' },
    { value: 'week', label: 'Settimana' },
    { value: 'month', label: 'Mese' },
  ];
  protected readonly range = signal<ActivityRange>('week');

  private readonly period = computed(() => ({ from: activityStart(this.range()), to: new Date(Date.now() + 60_000) }));
  private readonly wakesRes = this.agent.wakes(this.period);
  private readonly automationsRes = this.agent.automations();
  private readonly newsRes = this.agent.news(200);
  private readonly notificationsRes = this.agent.notifications(200);
  private readonly hubRes = this.agent.hub();

  protected readonly data = computed(() =>
    toActivity(
      this.range(),
      valueOr(this.wakesRes, []),
      valueOr(this.automationsRes, []),
      valueOr(this.newsRes, []),
      valueOr(this.notificationsRes, []),
    ),
  );

  protected readonly hours = ACTIVITY_HOURS;
  protected readonly legend = ACTIVITY_LEGEND;
  protected readonly cost = computed(() => {
    const b = valueOr(this.hubRes, null)?.budget;
    return { spent: b?.spentEur ?? 0, limit: b?.limitEur ?? 0 };
  });
  protected readonly costPct = computed(() => Math.round(valueOr(this.hubRes, null)?.budget.pct ?? 0));

  protected readonly num = (v: number) => formatNumber(v);
  protected readonly funnelNote = computed(() => {
    const d = this.data();
    const n = d.notifications;
    return `${n} ${n === 1 ? 'notifica' : 'notifiche'} su ${formatNumber(d.articles)} articoli: l'agente ti disturba solo quando conta.`;
  });
}
