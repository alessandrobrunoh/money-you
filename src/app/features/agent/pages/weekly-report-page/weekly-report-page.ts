import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { WaterfallChart } from '../../../../shared/charts';
import { Badge } from '../../../../shared/ui/badge/badge';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AGENT_A_WEEKLY, EcbScenario } from '../../data/agent-a-reports.mock';

/** 7.6 Report settimanale — hero, predictions check, growth waterfall, ECB scenario, next week. */
@Component({
  selector: 'mu-weekly-report-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    Card,
    Icon,
    IconButton,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    Badge,
    ButtonGroup,
    WaterfallChart,
  ],
  templateUrl: './weekly-report-page.html',
  styleUrl: './weekly-report-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WeeklyReportPage {
  protected readonly report = AGENT_A_WEEKLY;

  protected readonly scenarioOptions: ButtonGroupOption<EcbScenario>[] = [
    { value: 'none', label: 'Nessun taglio' },
    { value: 'cut25', label: '−25 pb' },
    { value: 'cut50', label: '−50 pb' },
  ];
  protected readonly scenario = signal<EcbScenario>('cut25');
  protected readonly outcome = computed(() => this.report.scenarios[this.scenario()]);

  protected share(): void {
    void navigator.share?.({ title: `Report n° ${this.report.number}`, text: this.report.title }).catch(() => undefined);
  }
}
