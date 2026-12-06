import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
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
import { AgentReportsApi } from '../../data/agent-reports-api';
import type { MorningBodyDto } from '../../data/agent-reports.dto';
import { toMorningReport } from '../../data/agent-reports.models';

/**
 * 7.5 Report del mattino — headline, KPIs, summary, relevant news, actions, feedback.
 * Shows the latest morning report, or the report in `?id=` (special reports from the archive use this layout too).
 */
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
  /** `?id=` query param (component input binding): a specific report instead of the latest. */
  readonly id = input<string>();

  private readonly source = inject(AgentReportsApi).reportResource<MorningBodyDto>('morning', this.id);
  protected readonly report = computed(() => {
    const r = this.source.report();
    return r ? toMorningReport(r) : null;
  });
  protected readonly loading = this.source.loading;
  protected readonly empty = this.source.empty;
  protected readonly error = computed(() => {
    const e = this.source.error();
    return e ? errorMessage(e) : null;
  });
  protected readonly hasKpis = computed(() => {
    const r = this.report();
    return !!r && (r.yesterday !== null || r.week !== null || r.adherence !== null);
  });

  protected readonly vote = signal<FeedbackValue>(null);
  /** "Ascolta" toggle (text-to-speech is mocked). */
  protected readonly listening = signal(false);

  protected share(): void {
    const title = this.report()?.title ?? '';
    void navigator.share?.({ title: 'Report del mattino', text: title }).catch(() => undefined);
  }
}
