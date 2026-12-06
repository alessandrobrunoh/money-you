import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ProgressRing } from '../../../../shared/charts';
import { EuroPipe } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Checkbox } from '../../../../shared/ui/checkbox/checkbox';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  REBALANCE_AMOUNT,
  REBALANCE_SCENARIOS,
  REBALANCE_SCORE_NOW,
  RebalanceMode,
} from '../../data/rebalance.mock';

/** 4.6 Ribilancia — December deposit split per platform; buy-only vs buy+sell scenarios. */
@Component({
  selector: 'mu-rebalance-page',
  imports: [
    ProgressRing,
    EuroPipe,
    Amount,
    Avatar,
    BottomActions,
    Button,
    ButtonGroup,
    Callout,
    Card,
    Checkbox,
    List,
    ListIcon,
    ListItem,
    Page,
    SectionHeader,
    TopAppBar,
  ],
  templateUrl: './rebalance-page.html',
  styleUrl: './rebalance-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RebalancePage {
  private readonly router = inject(Router);

  protected readonly amount = REBALANCE_AMOUNT;
  protected readonly scoreNow = REBALANCE_SCORE_NOW;

  protected readonly modeOptions: ButtonGroupOption<RebalanceMode>[] = [
    { value: 'buy', label: 'Solo acquisti' },
    { value: 'sell', label: 'Anche vendite' },
  ];
  protected readonly mode = signal<RebalanceMode>('buy');

  protected readonly scenario = computed(() => REBALANCE_SCENARIOS[this.mode()]);

  protected readonly platforms = computed(() =>
    this.scenario().platforms.map((p) => ({ ...p, total: p.actions.reduce((sum, a) => sum + a.amount, 0) })),
  );

  /** Ids of actions marked as executed (shared across scenarios: same id = same order). */
  protected readonly executed = signal<ReadonlySet<string>>(new Set(['tr-ftse']));

  protected readonly allExecuted = computed(() => {
    const done = this.executed();
    return this.scenario().platforms.every((p) => p.actions.every((a) => done.has(a.id)));
  });

  protected setExecuted(id: string, checked: boolean): void {
    this.executed.update((set) => {
      const next = new Set(set);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected markAll(): void {
    if (this.allExecuted()) {
      void this.router.navigateByUrl('/plans/monthly');
      return;
    }
    const ids = this.scenario().platforms.flatMap((p) => p.actions.map((a) => a.id));
    this.executed.update((set) => new Set([...set, ...ids]));
  }
}
