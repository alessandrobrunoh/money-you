import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentAStepTimeline } from '../../components/agent-a-step-timeline/agent-a-step-timeline';
import { agentARun } from '../../data/agent-a-run.mock';

/** 7.4 Esecuzione dell'agente — trigger, steps, conclusion, sources and cost of one run. */
@Component({
  selector: 'mu-agent-run-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    Card,
    Icon,
    IconButton,
    ListIcon,
    Avatar,
    List,
    ListItem,
    SectionHeader,
    AgentAStepTimeline,
  ],
  templateUrl: './agent-run-page.html',
  styleUrl: './agent-run-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentRunPage {
  /** Route param `:id`. */
  readonly id = input<string>();

  protected readonly run = computed(() => agentARun(this.id()));

  protected share(): void {
    const run = this.run();
    void navigator.share?.({ title: `Esecuzione delle ${run.time}`, text: run.conclusion }).catch(() => undefined);
  }
}
