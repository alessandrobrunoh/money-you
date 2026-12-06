import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { LineChart } from '../../../../shared/charts';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Card } from '../../../../shared/ui/card/card';
import { ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Shape } from '../../../../shared/ui/shape/shape';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentReportsApi } from '../../data/agent-reports-api';
import {
  REPORT_FILTERS,
  REPORT_ROUTES,
  REPORT_TONES,
  ReportFilter,
  matchesFilter,
  toAccuracy,
  toArchivedReport,
  toLearnings,
} from '../../data/agent-reports.models';

/** 7.7 Archivio report: prediction accuracy, what the agent learned, filterable report list. */
@Component({
  selector: 'mu-reports-archive-page',
  imports: [
    RouterLink,
    TopAppBar,
    IconButton,
    Page,
    Card,
    Shape,
    LineChart,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    ChipSet,
    Avatar,
  ],
  templateUrl: './reports-archive-page.html',
  styleUrl: './reports-archive-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportsArchivePage {
  private readonly api = inject(AgentReportsApi);
  private readonly reportsRes = this.api.reportsResource();
  private readonly predictionsRes = this.api.predictionsResource();
  private readonly memoryRes = this.api.memoryResource();

  protected readonly accuracy = computed(() => toAccuracy(this.predictionsRes.hasValue() ? this.predictionsRes.value().items : []));
  protected readonly accuracyLabel = computed(() => {
    const a = this.accuracy();
    if (a.history.length < 2) return 'Previsioni azzeccate';
    return `Previsioni azzeccate da ${a.labels[0]} a ${a.labels[a.labels.length - 1]}: dal ${a.history[0]}% al ${a.history[a.history.length - 1]}%`;
  });
  protected readonly series = computed(() => [
    { values: [...this.accuracy().history], area: true, endDot: true, label: 'Previsioni azzeccate' },
  ]);

  protected readonly learnings = computed(() => toLearnings(this.memoryRes.hasValue() ? this.memoryRes.value() : []));

  protected readonly filters = REPORT_FILTERS;
  protected readonly routes = REPORT_ROUTES;
  protected readonly tones = REPORT_TONES;

  protected readonly filter = signal<ReportFilter>('all');
  private readonly all = computed(() => (this.reportsRes.hasValue() ? this.reportsRes.value() : []).map(toArchivedReport));
  protected readonly reports = computed(() => this.all().filter((r) => matchesFilter(r.kind, this.filter())));
  protected readonly loading = computed(() => this.reportsRes.isLoading());
  protected readonly error = computed(() => {
    const e = this.reportsRes.error();
    return e ? errorMessage(e) : null;
  });
}
