import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProgressBar, ProgressRing, StackedBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  BUILDER_FREE_BUDGET,
  BUILDER_MONTHLY,
  DRAFT_ROWS,
  PLAN_TEMPLATES,
  PlanTemplateId,
} from '../../data/plans.mock';

/** 4.2 Nuovo piano · Allocazione (Bozza v4) — step 2 of 3: what you buy every month. */
@Component({
  selector: 'mu-plan-builder-page',
  imports: [
    RouterLink,
    ProgressBar,
    ProgressRing,
    StackedBar,
    EuroPipe,
    PercentPipe,
    Amount,
    BottomActions,
    Button,
    Card,
    ChipSet,
    Icon,
    IconButton,
    List,
    ListItem,
    Page,
    TopAppBar,
  ],
  templateUrl: './plan-builder-page.html',
  styleUrl: './plan-builder-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanBuilderPage {
  protected readonly monthly = BUILDER_MONTHLY;
  protected readonly freeBudget = BUILDER_FREE_BUDGET;

  /** Bar scale of the per-row mini progress (35% fills ~87% as in the mockup). */
  protected readonly barMax = 40;

  protected readonly templateOptions: ChipOption<PlanTemplateId>[] = PLAN_TEMPLATES.map((t) => ({
    value: t.id,
    label: t.label,
    icon: t.icon,
  }));

  /** Selected template chip; `null` = the draft v4 as saved. */
  protected readonly template = signal<PlanTemplateId | null>(null);

  protected readonly rows = computed(() => {
    const id = this.template();
    return PLAN_TEMPLATES.find((t) => t.id === id)?.rows ?? DRAFT_ROWS;
  });

  protected readonly allocated = computed(() => this.rows().reduce((sum, r) => sum + r.pct, 0));

  protected readonly segments = computed(() =>
    this.rows().map((r) => ({ value: r.pct, color: r.color, label: r.name })),
  );
}
