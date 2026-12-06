import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { ProgressRing } from '../../../../shared/charts';
import { formatNumber } from '../../../../shared/format';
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
import { AgentSuggestionCard } from '../../components/agent-suggestion-card/agent-suggestion-card';
import { AgentApi, valueOr } from '../../data/agent-api';
import type { AgentAutomation, AgentMetric } from '../../data/agent.models';
import { addDays, dayOffset, startOfDay } from '../../data/agent-time';
import { budgetText, RUN_STATUS, toAgentStatus, toAutomations, toTodayRuns } from '../../data/agent-view';

/** Tab id → route of the sibling screens reachable from the agent tabs. */
const TAB_ROUTES: Record<string, string> = {
  attivita: '/agent',
  chat: '/agent/chat',
  report: '/agent/reports',
  memoria: '/agent/memory',
};

/** Open proposals shown on the home; the rest stay in the briefing. */
const MAX_SUGGESTIONS = 3;

/** 7.1 Agente — status, KPIs, AI budget, proposals to approve, today's runs and automations. */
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
    AgentSuggestionCard,
  ],
  templateUrl: './agent-page.html',
  styleUrl: './agent-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentPage {
  private readonly router = inject(Router);
  private readonly agent = inject(AgentApi);

  protected readonly tabs: readonly TabItem[] = [
    { id: 'attivita', label: 'Attività' },
    { id: 'chat', label: 'Chat' },
    { id: 'report', label: 'Report' },
    { id: 'memoria', label: 'Memoria' },
  ];
  protected readonly tab = signal('attivita');

  private readonly range = signal({ from: startOfDay(), to: addDays(startOfDay(), 7) });
  private readonly hubRes = this.agent.hub();
  private readonly automationsRes = this.agent.automations();
  private readonly wakesRes = this.agent.wakes(this.range);
  private readonly runsRes = this.agent.runs(50);
  private readonly newsRes = this.agent.news(200);
  private readonly suggestionsRes = this.agent.suggestions('open');

  private readonly hub = computed(() => valueOr(this.hubRes, null));

  protected readonly status = computed(() => toAgentStatus(this.hub()));

  protected readonly metrics = computed<AgentMetric[]>(() => {
    const hub = this.hub();
    // "Fonti lette": articles on the person's assets the agent picked up today (no per-day count of sources read).
    const sourcesToday = valueOr(this.newsRes, []).filter((a) => dayOffset(new Date(a.publishedAt)) === 0).length;
    return [
      { icon: 'alarm', label: 'Sveglie oggi', value: formatNumber(hub?.wakesToday ?? 0) },
      { icon: 'newspaper', label: 'Fonti lette', value: formatNumber(sourcesToday) },
      { icon: 'description', label: 'Report', value: formatNumber(hub?.unreadReports ?? 0) },
    ];
  });

  protected readonly budgetPct = computed(() => Math.round(this.hub()?.budget.pct ?? 0));
  protected readonly budgetText = computed(() => {
    const b = this.hub()?.budget;
    return `${budgetText(b?.spentEur ?? 0, b?.limitEur ?? 0)} · si ferma da solo al limite`;
  });

  protected readonly today = computed(() =>
    toTodayRuns(valueOr(this.wakesRes, []), valueOr(this.runsRes, []), valueOr(this.automationsRes, [])),
  );
  protected readonly runStatus = RUN_STATUS;

  protected readonly suggestions = computed(() => valueOr(this.suggestionsRes, []).slice(0, MAX_SUGGESTIONS));
  protected readonly suggestionCount = computed(() => valueOr(this.suggestionsRes, []).length);

  protected readonly automations = computed(() =>
    toAutomations(valueOr(this.automationsRes, []), this.agent.personId(), this.agent.isAdmin()),
  );
  /** Switch state while a toggle is in flight (or after it failed and was reverted). */
  private readonly toggled = signal<Record<string, boolean>>({});
  private readonly toggling = signal<Record<string, boolean>>({});
  protected readonly automationError = signal<string | null>(null);

  protected enabled(a: AgentAutomation): boolean {
    return this.toggled()[a.id] ?? a.enabled;
  }

  protected busy(a: AgentAutomation): boolean {
    return !!this.toggling()[a.id];
  }

  protected async toggle(a: AgentAutomation, checked: boolean): Promise<void> {
    const before = this.enabled(a);
    if (checked === before) return;
    this.automationError.set(null);
    this.toggled.update((m) => ({ ...m, [a.id]: checked }));
    this.toggling.update((m) => ({ ...m, [a.id]: true }));
    try {
      const saved = await this.agent.toggleAutomation(a.id);
      this.toggled.update((m) => ({ ...m, [a.id]: saved.enabled }));
      this.hubRes.reload();
    } catch (err) {
      this.toggled.update((m) => ({ ...m, [a.id]: before }));
      this.automationError.set(errorMessage(err));
    } finally {
      this.toggling.update((m) => ({ ...m, [a.id]: false }));
    }
  }

  protected onResolved(): void {
    this.hubRes.reload();
  }

  protected onTab(id: string): void {
    const route = TAB_ROUTES[id];
    if (route && id !== 'attivita') {
      void this.router.navigateByUrl(route);
    }
  }
}
