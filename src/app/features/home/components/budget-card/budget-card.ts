import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BudgetApi } from '../../../budget/data/budget-api';
import { monthNameOf } from '../../../budget/data/budget-format';
import { ProgressBar } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';

/**
 * 2.1 "Budget del mese": what is left to spend this month (`GET /budget/{YYYY-MM}`), with the share spent and the days
 * left. The whole card opens Budget (5.1). An account without a variable budget gets a setup line instead of "€ 0 su
 * € 0"; nothing is shown while loading or when the budget can't be read.
 */
@Component({
  selector: 'mu-budget-card',
  imports: [Card, Icon, ProgressBar, RouterLink],
  template: `
    @if (view(); as v) {
      <a mu-card routerLink="/budget" [gap]="10" [attr.aria-label]="v.ariaLabel">
        <div class="top">
          <div class="text">
            <span class="mu-label-m mu-text-variant">Budget di {{ v.month }}</span>
            <span class="headline" [class.over]="v.over">{{ v.headline }}</span>
          </div>
          <mu-icon name="chevron_right" class="mu-text-variant" />
        </div>
        @if (v.setup) {
          <span class="mu-body-s mu-text-variant">Imposta entrate e budget per sapere quanto puoi spendere.</span>
        } @else {
          <mu-progress-bar
            [value]="v.spentPct"
            [color]="v.over ? 'var(--mu-error)' : 'var(--mu-primary)'"
            [ariaLabel]="'Budget di ' + v.month + ' speso'"
            [valueText]="v.spentPct + '%'"
          />
          <span class="mu-body-s mu-text-variant">{{ v.detail }}</span>
        }
      </a>
    }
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
    .headline {
      font-size: 22px;
      line-height: 1.25;
      font-weight: 700;
      &.over {
        color: var(--mu-error);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetCard {
  private readonly api = inject(BudgetApi);

  constructor() {
    this.api.use('budget');
  }

  protected readonly view = computed(() => {
    const b = this.api.budget();
    if (!b || this.api.budgetError()) return null;
    const month = monthNameOf(b.month);
    if (!(b.variableBudget > 0)) {
      return { month, setup: true, over: false, headline: 'Budget da impostare', spentPct: 0, detail: '', ariaLabel: `Budget di ${month} da impostare` };
    }
    const daysLeft = Math.max(0, b.daysInMonth - b.daysPassed);
    const days = daysLeft === 1 ? '1 giorno rimasto' : `${daysLeft} giorni rimasti`;
    const over = b.overBudget || b.remainingBudget < 0;
    const headline = over
      ? `Sforato di ${formatEuro(Math.abs(b.remainingBudget))}`
      : `Restano ${formatEuro(b.remainingBudget)}`;
    const detail = `${formatEuro(b.totalSpent)} spesi su ${formatEuro(b.variableBudget)} · ${days}`;
    return {
      month,
      setup: false,
      over,
      headline,
      spentPct: Math.min(100, Math.round(b.spentPct)),
      detail,
      ariaLabel: `Budget di ${month}: ${headline}, ${detail}`,
    };
  });
}
