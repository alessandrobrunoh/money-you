import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { DonutChart } from '../../../../shared/charts';
import { PercentPipe } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { ScrollRow } from '../../../../shared/ui/scroll-row/scroll-row';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlanLegend, PlanLegendItem } from '../../components/plan-legend/plan-legend';
import { ACTIVE_PLAN, DRAFT_PLAN, PLAN_HISTORY } from '../../data/plans.mock';

/** 4.1 I miei piani — active plan, draft awaiting approval, history. */
@Component({
  selector: 'mu-plans-page',
  imports: [
    RouterLink,
    DonutChart,
    PercentPipe,
    Badge,
    Button,
    Card,
    Fab,
    Icon,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Media,
    Menu,
    Page,
    ScrollRow,
    SectionHeader,
    TopAppBar,
    PlanLegend,
  ],
  templateUrl: './plans-page.html',
  styleUrl: './plans-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlansPage {
  private readonly router = inject(Router);

  protected readonly plan = ACTIVE_PLAN;
  protected readonly draft = DRAFT_PLAN;
  protected readonly history = PLAN_HISTORY;

  protected readonly segments = ACTIVE_PLAN.slices.map((s) => ({ value: s.pct, color: s.color, label: s.label }));
  protected readonly legend: PlanLegendItem[] = ACTIVE_PLAN.slices
    .filter((s) => !s.hideInLegend)
    .map((s) => ({ label: s.label, value: `${s.pct}%`, color: s.color }));

  protected readonly planActions: MenuItem[] = [
    { value: '/plans/monthly', label: 'Piano di dicembre', icon: 'event_available' },
    { value: '/plans/targets', label: 'Modifica target', icon: 'tune' },
    { value: '/plans/rebalance', label: 'Ribilancia', icon: 'balance' },
  ];

  protected go(url: string): void {
    void this.router.navigateByUrl(url);
  }
}
