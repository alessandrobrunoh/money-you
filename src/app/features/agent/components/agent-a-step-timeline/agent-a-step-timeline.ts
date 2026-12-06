import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import type { RunStep } from '../../data/agent-a-run.mock';

/**
 * Vertical step timeline (7.4 "Cosa ha fatto"): a 40px expressive shape per step joined by a
 * 2px rail, title + duration on the first line, detail below. Highlighted steps use a filled
 * primary shape.
 */
@Component({
  selector: 'mu-agent-a-step-timeline',
  imports: [ListIcon],
  template: `
    <ol class="steps">
      @for (step of steps(); track step.title; let last = $last) {
        <li class="step">
          <span class="rail" aria-hidden="true">
            <mu-list-icon [icon]="step.icon" [shape]="step.shape" [tone]="step.highlight ? 'primary' : 'secondary'" [filled]="!!step.highlight" />
            @if (!last) {
              <span class="line"></span>
            }
          </span>
          <span class="body">
            <span class="top">
              <span class="title">{{ step.title }}</span>
              <span class="duration">{{ step.duration }}</span>
            </span>
            <span class="detail">{{ step.detail }}</span>
          </span>
        </li>
      }
    </ol>
  `,
  styles: `
    :host {
      display: block;
    }
    .steps {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .step {
      display: flex;
      gap: 14px;
    }
    .rail {
      display: flex;
      flex-direction: column;
      align-items: center;
      width: 40px;
      flex: none;
    }
    .line {
      flex: 1 1 0;
      width: 2px;
      border-radius: 1px;
      background: var(--mu-outline-variant);
    }
    .body {
      display: flex;
      flex: 1 1 0;
      min-width: 0;
      flex-direction: column;
      gap: 2px;
      padding: 8px 0 18px;
    }
    .top {
      display: flex;
      align-items: baseline;
      gap: 8px;
    }
    .title {
      flex: 1 1 0;
      min-width: 0;
      font-size: 16px;
      line-height: 19px;
      font-weight: 600;
      letter-spacing: 0.1px;
      color: var(--mu-on-surface);
    }
    .duration {
      font-size: 12px;
      line-height: 16px;
      font-weight: 600;
      letter-spacing: 0.4px;
      color: var(--mu-on-surface-variant);
      white-space: nowrap;
    }
    .detail {
      font-size: 12px;
      line-height: 15px;
      letter-spacing: 0.3px;
      color: var(--mu-on-surface-variant);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentAStepTimeline {
  readonly steps = input.required<readonly RunStep[]>();
}
