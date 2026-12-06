import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ProgressBar } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Shape } from '../../../../shared/ui/shape/shape';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBDayStrip, DayStripItem } from '../../components/agent-b-day-strip/agent-b-day-strip';
import { Alarm, ALARM_DAYS, ALARM_LIMITS, ALARMS } from '../../data/agent-b-alarms.mock';

interface AlarmRow extends Alarm {
  supporting: string;
}

/** 7.10 Sveglie dell'agente: week strip, scheduled wake-ups, limits and quiet hours. */
@Component({
  selector: 'mu-alarms-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TopAppBar,
    IconButton,
    Page,
    AgentBDayStrip,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    Badge,
    Card,
    ProgressBar,
    Shape,
    Icon,
    Switch,
    Fab,
  ],
  templateUrl: './alarms-page.html',
  styleUrl: './alarms-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlarmsPage {
  protected readonly limits = ALARM_LIMITS;
  protected readonly aiSpendText = `${formatEuro(ALARM_LIMITS.aiSpend, { decimals: 2 })} di ${formatEuro(ALARM_LIMITS.aiBudget)}`;
  protected readonly quiet = signal(true);

  protected readonly days: DayStripItem[] = ALARM_DAYS.map((d) => ({
    ...d,
    count: ALARMS.filter((a) => a.day === d.offset).length,
  }));

  protected readonly selected = signal(0);

  protected readonly dayTitle = computed(() => {
    const d = ALARM_DAYS[this.selected()];
    return d.offset === 0 ? 'Oggi' : d.offset === 1 ? 'Domani' : `${d.dowLong} ${d.date}`;
  });

  protected readonly dayAlarms = computed(() => this.rows(ALARMS.filter((a) => a.day === this.selected()), false));
  protected readonly nextAlarms = computed(() => this.rows(ALARMS.filter((a) => a.day > this.selected()), true));

  private rows(alarms: readonly Alarm[], withDay: boolean): AlarmRow[] {
    return alarms.map((a) => ({
      ...a,
      supporting: `${withDay ? ALARM_DAYS[a.day].dowShort + ' ' : ''}${a.time} · ${a.detail}`,
    }));
  }
}
