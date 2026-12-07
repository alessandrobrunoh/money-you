import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EuroPipe } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Icon } from '../../../../shared/ui/icon/icon';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import type { ChatAnswer } from '../../data/agent.models';

/**
 * Body of an agent chat bubble (7.2): rich "allocation" answer (list of positions, adherence
 * chip, actions, data context), "impact" answer (big red delta + share badge) or plain text.
 * The bubble background/shape is drawn by the host.
 */
@Component({
  selector: 'mu-agent-a-chat-answer',
  imports: [RouterLink, EuroPipe, Badge, Button, Icon, List, ListItem],
  template: `
    @if (allocation(); as a) {
        <p class="text mu-selectable">{{ a.intro }}</p>
        <mu-list surface="lowest" [radius]="16" class="rows">
          @for (row of a.rows; track row.name) {
            <mu-list-item headlineStyle="strong" [headline]="row.name" [supporting]="row.platform" [value]="row.amount | euro" valueSize="s">
              <span leading class="marker" [style.background]="row.color"></span>
            </mu-list-item>
          }
        </mu-list>
        <div class="score">
          <mu-badge tone="success" icon="trending_up">{{ a.score }}</mu-badge>
          <span class="mu-body-s mu-text-variant">{{ a.scoreNote }}</span>
        </div>
        <div class="actions">
          <a mu-button routerLink="/plans/rebalance">Apri in Ribilancia</a>
          <button type="button" mu-button="outlined" (click)="ask.emit('Perché?')">Perché?</button>
        </div>
        <div class="context">
          <mu-icon name="database" [size]="14" />
          <span class="mu-body-s">{{ a.context }}</span>
        </div>
    } @else if (impact(); as i) {
        <div class="impact">
          @if (i.amount !== null) {
            <span class="impact-value">{{ i.amount < 0 ? '−' : '+' }} {{ (i.amount < 0 ? -i.amount : i.amount) | euro }}</span>
          }
          <mu-badge tone="error">{{ i.share }}</mu-badge>
        </div>
        <p class="text mu-selectable">{{ i.text }}</p>
    } @else if (plain(); as t) {
        <p class="text mu-selectable">{{ t.text }}</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    :host(.impact-host) {
      gap: 10px;
    }
    .text {
      margin: 0;
      font-size: 14px;
      line-height: 20px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface);
    }
    .rows {
      --mu-list-item-padding: 10px 12px;
    }
    .marker {
      display: block;
      width: 8px;
      height: 28px;
      border-radius: 5px;
    }
    .score,
    .actions,
    .context,
    .impact {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .context {
      gap: 6px;
      color: var(--mu-on-surface-variant);
    }
    .impact {
      gap: 10px;
    }
    .impact-value {
      font-size: 24px;
      line-height: 1.2;
      font-weight: 700;
      color: var(--mu-error);
      white-space: nowrap;
    }
  `,
  host: {
    '[class.impact-host]': 'answer().kind !== "allocation"',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentAChatAnswer {
  readonly answer = input.required<ChatAnswer>();
  /** Follow-up question asked from inside the answer ("Perché?"). */
  readonly ask = output<string>();

  protected readonly allocation = computed(() => {
    const a = this.answer();
    return a.kind === 'allocation' ? a : null;
  });
  protected readonly impact = computed(() => {
    const a = this.answer();
    return a.kind === 'impact' ? a : null;
  });
  protected readonly plain = computed(() => {
    const a = this.answer();
    return a.kind === 'text' ? a : null;
  });
}
