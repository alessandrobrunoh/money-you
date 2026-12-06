import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Card } from '../../../../shared/ui/card/card';
import { Feedback, FeedbackValue } from '../../../../shared/ui/feedback/feedback';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBActionCard } from '../../components/agent-b-action-card/agent-b-action-card';
import { BRIEFING_ACTIONS, BRIEFING_KPIS, BRIEFING_MONTH } from '../../data/agent-b-briefing.mock';

/** 7.8 Briefing AI: "In 30 secondi" summary and actionable suggestion cards. */
@Component({
  selector: 'mu-briefing-page',
  imports: [TopAppBar, IconButton, Menu, Page, Card, ListIcon, AgentBActionCard, Feedback],
  templateUrl: './briefing-page.html',
  styleUrl: './briefing-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BriefingPage {
  protected readonly month = BRIEFING_MONTH;
  protected readonly kpis = BRIEFING_KPIS;
  protected readonly actions = BRIEFING_ACTIONS;
  protected readonly vote = signal<FeedbackValue>(null);

  protected readonly menuItems: MenuItem[] = [
    { value: 'reset', label: 'Ripristina suggerimenti', icon: 'restart_alt' },
    { value: 'share', label: 'Condividi', icon: 'share' },
  ];
  /** Bumped to re-create the cards in their open state. */
  protected readonly generation = signal(0);

  protected onMenu(value: string): void {
    if (value === 'reset') this.generation.update((g) => g + 1);
  }
}
