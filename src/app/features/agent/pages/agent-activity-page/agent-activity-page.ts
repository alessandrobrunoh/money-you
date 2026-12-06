import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { BarList, Funnel, Heatmap, Legend, ProgressRing } from '../../../../shared/charts';
import { EuroPipe, formatNumber } from '../../../../shared/format';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Card } from '../../../../shared/ui/card/card';
import { Page } from '../../../../shared/ui/page/page';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  ACTIVITY_A_HOURS,
  ACTIVITY_A_LEGEND,
  ActivityRange,
  AGENT_A_ACTIVITY,
  AGENT_A_AI_COST,
} from '../../data/agent-a-activity.mock';

/** 7.3 Attività dell'agente — wakes, filtering funnel, runs per automation, AI cost. */
@Component({
  selector: 'mu-agent-activity-page',
  imports: [TopAppBar, Page, ButtonGroup, StatGrid, StatTile, Card, Heatmap, Legend, Funnel, BarList, ProgressRing, EuroPipe],
  templateUrl: './agent-activity-page.html',
  styleUrl: './agent-activity-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentActivityPage {
  protected readonly ranges: ButtonGroupOption<ActivityRange>[] = [
    { value: 'day', label: 'Giorno' },
    { value: 'week', label: 'Settimana' },
    { value: 'month', label: 'Mese' },
  ];
  protected readonly range = signal<ActivityRange>('week');
  protected readonly data = computed(() => AGENT_A_ACTIVITY[this.range()]);

  protected readonly hours = ACTIVITY_A_HOURS;
  protected readonly legend = ACTIVITY_A_LEGEND;
  protected readonly cost = AGENT_A_AI_COST;
  protected readonly costPct = Math.round((AGENT_A_AI_COST.spent / AGENT_A_AI_COST.limit) * 100);

  protected readonly num = (v: number) => formatNumber(v);
  protected readonly funnelNote = computed(() => {
    const d = this.data();
    const n = d.notifications;
    return `${n} ${n === 1 ? 'notifica' : 'notifiche'} su ${formatNumber(d.articles)} articoli: l'agente ti disturba solo quando conta.`;
  });
}
