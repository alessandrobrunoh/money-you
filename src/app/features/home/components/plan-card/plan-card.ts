import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ProgressBar } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Card } from '../../../../shared/ui/card/card';
import { MenuItem } from '../../../../shared/ui/menu/menu';
import { SplitButton } from '../../../../shared/ui/split-button/split-button';
import { HOME_PLAN_ACTIONS, HomePlanSummary, PlanAction } from '../../data/home.models';

/** Menu for people who can't edit the plan (viewer, beneficiary). */
const READ_ONLY_ACTIONS: MenuItem<PlanAction>[] = [{ value: 'plans', label: 'I miei piani', icon: 'list_alt' }];
import { maskAmount } from '../mask';

/** 2.1 "Plan Card": what is left of this month's plan, wavy progress and the "Apri il piano" split button. */
@Component({
  selector: 'mu-plan-card',
  imports: [Card, ProgressBar, SplitButton],
  template: `
    <mu-card>
      <div class="top">
        <div class="text">
          <span class="mu-label-m mu-text-variant">
            Piano di {{ plan().month }} · {{ plan().doneItems }} di {{ plan().totalItems }} voci
          </span>
          <span class="missing">{{ missingText() }}</span>
        </div>
        <span class="pct">{{ pct() }}%</span>
      </div>
      <mu-progress-bar [value]="pct()" wavy [ariaLabel]="'Piano di ' + plan().month" />
      <span class="mu-body-s mu-text-variant">{{ paidText() }} · scade il {{ plan().dueDay }}</span>
      <mu-split-button
        label="Apri il piano"
        icon="event_available"
        menuLabel="Altre azioni sul piano"
        [items]="actions()"
        (primaryClick)="action.emit('open')"
        (itemSelect)="onItem($event)"
      />
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
    .top {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .text {
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .missing {
      font-size: 24px;
      line-height: 1.2;
      font-weight: 700;
      white-space: nowrap;
    }
    .pct {
      font-size: 22px;
      line-height: 1.2;
      font-weight: 700;
      color: var(--mu-primary);
    }
    mu-split-button {
      align-self: flex-start;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanCard {
  readonly plan = input.required<HomePlanSummary>();
  readonly hidden = input(false);
  /** Without `plan.edit` the menu only offers to look at the month. */
  readonly canEdit = input(true);
  readonly action = output<PlanAction>();

  /** "Salta questo mese" only while something is still to do. */
  protected readonly actions = computed(() => {
    if (!this.canEdit()) return READ_ONLY_ACTIONS;
    const open = this.plan().doneItems < this.plan().totalItems;
    return HOME_PLAN_ACTIONS.filter((a) => a.value !== 'skip' || open);
  });
  protected readonly pct = computed(() => Math.round(this.plan().pct));
  protected readonly missingText = computed(() => {
    const left = Math.max(0, this.plan().amount - this.plan().paid);
    return left === 0 ? 'Piano completato' : maskAmount(`Mancano ${formatEuro(left)}`, this.hidden());
  });
  protected readonly paidText = computed(() =>
    maskAmount(`${formatEuro(this.plan().paid)} di ${formatEuro(this.plan().amount)}`, this.hidden()),
  );

  protected onItem(item: MenuItem<PlanAction>): void {
    this.action.emit(item.value);
  }
}
