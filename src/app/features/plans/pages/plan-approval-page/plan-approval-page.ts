import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NumberPipe, PercentPipe } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PLAN_APPROVERS, PLAN_CHANGES, PLAN_EFFECTS, PLAN_NOTES } from '../../data/plans.mock';

/** 4.3 Approva piano — v3 → v4 comparison, estimated effects and co-owner approvals. */
@Component({
  selector: 'mu-plan-approval-page',
  imports: [
    RouterLink,
    NumberPipe,
    PercentPipe,
    Avatar,
    Badge,
    BottomActions,
    Button,
    List,
    ListIcon,
    ListItem,
    Page,
    SectionHeader,
    StatGrid,
    StatTile,
    TopAppBar,
  ],
  templateUrl: './plan-approval-page.html',
  styleUrl: './plan-approval-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanApprovalPage {
  protected readonly changes = PLAN_CHANGES;
  protected readonly effects = PLAN_EFFECTS;
  protected readonly notes = PLAN_NOTES;
  protected readonly approvers = PLAN_APPROVERS;

  protected readonly approvedCount = `${PLAN_APPROVERS.filter((a) => a.approved).length} di ${PLAN_APPROVERS.length}`;
}
