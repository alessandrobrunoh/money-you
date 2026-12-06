import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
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
import {
  ARCHIVED_REPORTS,
  LEARNINGS,
  PREDICTION_ACCURACY,
  REPORT_FILTERS,
  REPORT_ROUTES,
  REPORT_TONES,
  ReportKind,
} from '../../data/agent-b-reports.mock';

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
  protected readonly accuracy = PREDICTION_ACCURACY;
  protected readonly accuracyPct = Math.round((PREDICTION_ACCURACY.hits / PREDICTION_ACCURACY.total) * 100);
  protected readonly learnings = LEARNINGS;
  protected readonly filters = REPORT_FILTERS;
  protected readonly routes = REPORT_ROUTES;
  protected readonly tones = REPORT_TONES;

  protected readonly series = [{ values: [...PREDICTION_ACCURACY.history], area: true, endDot: true, label: 'Previsioni azzeccate' }];

  protected readonly filter = signal<ReportKind | 'all'>('all');
  protected readonly reports = computed(() => {
    const f = this.filter();
    return f === 'all' ? ARCHIVED_REPORTS : ARCHIVED_REPORTS.filter((r) => r.kind === f);
  });
}
