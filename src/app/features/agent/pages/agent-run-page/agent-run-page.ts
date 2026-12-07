import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MaskPipe } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Card } from '../../../../shared/ui/card/card';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentAStepTimeline } from '../../components/agent-a-step-timeline/agent-a-step-timeline';
import { AgentSuggestionCard } from '../../components/agent-suggestion-card/agent-suggestion-card';
import { AgentApi, valueOr } from '../../data/agent-api';
import { toAgentRun } from '../../data/agent-view';

const HOUR_MS = 3_600_000;
const RUNNING_POLL_MS = 3_000;

/** 7.4 Esecuzione dell'agente — trigger, steps, conclusion, sources, proposals and cost of one run. */
@Component({
  selector: 'mu-agent-run-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    Card,
    ErrorState,
    Icon,
    IconButton,
    ListIcon,
    Avatar,
    List,
    ListItem,
    SectionHeader,
    AgentAStepTimeline,
    AgentSuggestionCard,
    MaskPipe,
  ],
  templateUrl: './agent-run-page.html',
  styleUrl: './agent-run-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentRunPage {
  private readonly agent = inject(AgentApi);

  /** Route param `:id` (the run UUID). */
  readonly id = input<string>();

  protected readonly runRes = this.agent.run(this.id);
  private readonly dto = computed(() => valueOr(this.runRes, null));

  /** The wake that started the run, looked up around its start (wakes are listed by time range). */
  private readonly wakeWindow = computed(() => {
    const run = this.dto();
    if (!run?.wakeId) return null;
    const at = new Date(run.startedAt).getTime();
    return { from: new Date(at - 24 * HOUR_MS), to: new Date(at + HOUR_MS) };
  });
  private readonly wakesRes = this.agent.wakes(this.wakeWindow);
  private readonly automationsRes = this.agent.automations();
  private readonly suggestionsRes = this.agent.suggestions();

  private readonly wake = computed(() => {
    const id = this.dto()?.wakeId;
    return valueOr(this.wakesRes, []).find((w) => w.id === id) ?? null;
  });
  private readonly automation = computed(() => {
    const id = this.wake()?.automationId;
    return id ? (valueOr(this.automationsRes, []).find((a) => a.id === id) ?? null) : null;
  });

  protected readonly run = computed(() => toAgentRun(this.dto(), this.wake(), this.automation()));

  constructor() {
    // A run that is still going has no duration or conclusion yet: refresh until it ends.
    effect((onCleanup) => {
      if (!this.run()?.running) return;
      const timer = setTimeout(() => this.runRes.reload(), RUNNING_POLL_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  /** Proposals the run produced (D9: approving them goes through `agent.approve`). */
  protected readonly proposals = computed(() => {
    const run = this.dto();
    if (!run) return [];
    const ids = new Set(run.suggestionIds);
    return valueOr(this.suggestionsRes, []).filter((s) => ids.has(s.id));
  });

  protected share(): void {
    const run = this.run();
    if (!run) return;
    void navigator.share?.({ title: `Esecuzione · ${run.time}`, text: run.conclusion }).catch(() => undefined);
  }
}
