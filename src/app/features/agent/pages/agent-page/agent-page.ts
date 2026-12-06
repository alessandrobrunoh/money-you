import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ProgressRing } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TabItem, Tabs } from '../../../../shared/ui/tabs/tabs';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  AGENT_A_AUTOMATIONS,
  AGENT_A_BUDGET,
  AGENT_A_METRICS,
  AGENT_A_RUN_STATUS,
  AGENT_A_STATUS,
  AGENT_A_TODAY,
} from '../../data/agent-a-home.mock';

/** Tab id → route of the sibling screens reachable from the agent tabs. */
const TAB_ROUTES: Record<string, string> = {
  attivita: '/agent',
  chat: '/agent/chat',
  report: '/agent/reports',
  memoria: '/agent/memory',
};

/** 7.1 Agente — status, KPIs, AI budget, today's runs and automations. */
@Component({
  selector: 'mu-agent-page',
  imports: [
    RouterLink,
    TopAppBar,
    Tabs,
    Page,
    Card,
    StatGrid,
    StatTile,
    ProgressRing,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    Switch,
    Button,
    IconButton,
    Fab,
  ],
  templateUrl: './agent-page.html',
  styleUrl: './agent-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentPage {
  private readonly router = inject(Router);

  protected readonly tabs: readonly TabItem[] = [
    { id: 'attivita', label: 'Attività' },
    { id: 'chat', label: 'Chat' },
    { id: 'report', label: 'Report' },
    { id: 'memoria', label: 'Memoria' },
  ];
  protected readonly tab = signal('attivita');

  protected readonly status = AGENT_A_STATUS;
  protected readonly metrics = AGENT_A_METRICS;
  protected readonly budget = AGENT_A_BUDGET;
  protected readonly today = AGENT_A_TODAY;
  protected readonly runStatus = AGENT_A_RUN_STATUS;

  protected readonly budgetPct = computed(() => Math.round((this.budget.spent / this.budget.limit) * 100));
  protected readonly budgetText = `${formatEuro(this.budget.spent, { decimals: 2 })} di ${formatEuro(this.budget.limit)} · si ferma da solo al limite`;

  /** Automations with a live on/off state. */
  protected readonly automations = AGENT_A_AUTOMATIONS.map((a) => ({ ...a, enabled: signal(a.enabled) }));

  protected onTab(id: string): void {
    const route = TAB_ROUTES[id];
    if (route && id !== 'attivita') {
      void this.router.navigateByUrl(route);
    }
  }
}
