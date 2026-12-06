import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProgressBar } from '../../../../shared/charts';
import { EuroPipe } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Card } from '../../../../shared/ui/card/card';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Goal } from '../../data/goal.model';
import { GOAL_TONE_COLOR, formatGoalPct, goalCardTone, goalProgress } from '../../data/goal-format';

/**
 * 6.1 goal card: tinted card (60% container per state) with icon shape, name, percentage,
 * wavy progress, "€ x di € y" + status tag and funding line. The whole card links to `/goals/<id>`.
 */
@Component({
  selector: 'mu-goal-card',
  imports: [RouterLink, Card, ListIcon, Badge, ProgressBar, EuroPipe],
  template: `
    @let g = goal();
    <a
      mu-card
      [routerLink]="['/goals', g.id]"
      [tone]="card().tone"
      [soft]="card().soft"
      [radius]="32"
      [attr.aria-label]="g.name + ', ' + pct() + ' raggiunto, ' + g.status"
    >
      <!-- Head composed locally: the 22px title must stay on one line (mu-media wraps it). -->
      <span class="head">
        <mu-list-icon [icon]="g.icon" [shape]="g.shape" [tone]="g.tone" filled [size]="56" [iconSize]="28" />
        <span class="head-text">
          <span class="name">{{ g.name }}</span>
          <span class="mu-body-s mu-text-variant">{{ g.description }}</span>
        </span>
        <span class="pct" [style.color]="color()">{{ pct() }}</span>
      </span>
      <mu-progress-bar
        wavy
        [value]="progress()"
        [color]="color()"
        trackColor="rgb(255 255 255 / 67%)"
        [ariaLabel]="'Avanzamento ' + g.name"
      />
      <div class="amounts">
        <span class="mu-title-s">{{ g.saved | euro }} di {{ g.target | euro }}</span>
        <mu-badge [tone]="g.tone" filled>{{ g.status }}</mu-badge>
      </div>
      <span class="mu-body-s mu-text-variant">{{ g.funding }}</span>
    </a>
  `,
  styles: `
    :host {
      display: block;
    }
    a {
      color: var(--mu-on-surface);
      text-decoration: none;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .head-text {
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .name {
      font-size: 22px;
      line-height: normal;
      font-weight: 700;
      white-space: nowrap;
    }
    .pct {
      font-size: 22px;
      font-weight: 700;
      line-height: normal;
    }
    .amounts {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoalCard {
  readonly goal = input.required<Goal>();

  protected readonly card = computed(() => goalCardTone(this.goal().tone));
  protected readonly color = computed(() => GOAL_TONE_COLOR[this.goal().tone]);
  protected readonly progress = computed(() => goalProgress(this.goal()));
  protected readonly pct = computed(() => formatGoalPct(this.goal()));
}
