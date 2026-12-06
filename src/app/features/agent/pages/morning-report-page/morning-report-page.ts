import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProgressRing } from '../../../../shared/charts';
import { PercentPipe } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Feedback, FeedbackValue } from '../../../../shared/ui/feedback/feedback';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AGENT_A_MORNING } from '../../data/agent-a-reports.mock';

/** 7.5 Report del mattino — headline, KPIs, summary, relevant news, actions, feedback. */
@Component({
  selector: 'mu-morning-report-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    Card,
    ListIcon,
    StatTile,
    ProgressRing,
    SectionHeader,
    List,
    ListItem,
    Badge,
    Button,
    IconButton,
    Feedback,
    BottomActions,
    PercentPipe,
  ],
  templateUrl: './morning-report-page.html',
  styleUrl: './morning-report-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MorningReportPage {
  protected readonly report = AGENT_A_MORNING;
  protected readonly vote = signal<FeedbackValue>(null);
  /** "Ascolta" toggle (text-to-speech is mocked). */
  protected readonly listening = signal(false);

  protected share(): void {
    void navigator.share?.({ title: 'Report del mattino', text: this.report.title }).catch(() => undefined);
  }
}
