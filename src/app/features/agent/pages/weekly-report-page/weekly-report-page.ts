import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { WaterfallChart } from '../../../../shared/charts';
import { MaskPipe } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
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
import { AgentReportsApi } from '../../data/agent-reports-api';
import type { WeeklyBodyDto } from '../../data/agent-reports.dto';
import { EcbScenario, toWeeklyReport } from '../../data/agent-reports.models';

const SCENARIO_LABELS: Record<EcbScenario, string> = { none: 'Nessun taglio', cut25: '−25 pb', cut50: '−50 pb' };

/**
 * 7.6 Report settimanale — hero, predictions check, growth waterfall, ECB scenario, next week.
 * Shows the latest weekly report, or the report in `?id=`.
 */
@Component({
  selector: 'mu-weekly-report-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    Card,
    ErrorState,
    Icon,
    IconButton,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    Badge,
    ButtonGroup,
    WaterfallChart,
    MaskPipe,
  ],
  templateUrl: './weekly-report-page.html',
  styleUrl: './weekly-report-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WeeklyReportPage {
  /** `?id=` query param (component input binding): a specific report instead of the latest. */
  readonly id = input<string>();

  private readonly source = inject(AgentReportsApi).reportResource<WeeklyBodyDto>('weekly', this.id);
  protected readonly report = computed(() => {
    const r = this.source.report();
    return r ? toWeeklyReport(r) : null;
  });
  protected readonly loading = this.source.loading;
  protected readonly empty = this.source.empty;
  protected readonly error = this.source.error;

  protected reload(): void {
    this.source.reload();
  }

  /** Scenario options the report actually has, in the mockup order. */
  protected readonly scenarioOptions = computed<ButtonGroupOption<EcbScenario>[]>(() => {
    const s = this.report()?.scenarios ?? {};
    return (Object.keys(SCENARIO_LABELS) as EcbScenario[]).filter((k) => s[k]).map((value) => ({ value, label: SCENARIO_LABELS[value] }));
  });
  protected readonly scenario = signal<EcbScenario>('cut25');
  protected readonly outcome = computed(() => {
    const s = this.report()?.scenarios ?? {};
    const first = this.scenarioOptions()[0];
    return s[this.scenario()] ?? (first ? s[first.value] : undefined) ?? null;
  });

  protected share(): void {
    const r = this.report();
    if (!r) return;
    void navigator.share?.({ title: `Report n° ${r.number}`, text: r.title }).catch(() => undefined);
  }
}
