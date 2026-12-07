import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProgressRing } from '../../../../shared/charts';
import { MaskPipe, NumberPipe, PercentPipe } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { Feedback, FeedbackValue } from '../../../../shared/ui/feedback/feedback';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { SignTonePipe } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentReportsApi } from '../../data/agent-reports-api';
import type { MorningBodyDto } from '../../data/agent-reports.dto';
import { toMorningReport } from '../../data/agent-reports.models';

/**
 * 7.5 Report del mattino — headline, KPIs, summary (one line per point), relevant news with their impact pill,
 * actions with an optional link button, feedback. Shows the latest morning report, or the report in `?id=`
 * (special reports from the archive use this layout too). The hero is tertiary: it is the agent speaking.
 */
@Component({
  selector: 'mu-morning-report-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    Card,
    ErrorState,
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
    NumberPipe,
    MaskPipe,
    SignTonePipe,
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
  protected readonly error = this.source.error;
  protected readonly hasKpis = computed(() => {
    const r = this.report();
    return !!r && (r.yesterday !== null || r.week !== null || r.adherence !== null || r.kpis.length > 0);
  });

  protected readonly vote = signal<FeedbackValue>(null);

  protected reload(): void {
    this.source.reload();
  }

  protected share(): void {
    const r = this.report();
    if (!r) return;
    const text = [r.title, ...r.summary].join('\n');
    void navigator.share?.({ title: 'Report del mattino', text }).catch(() => undefined);
  }
}
