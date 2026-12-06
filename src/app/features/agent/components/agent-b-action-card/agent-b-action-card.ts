import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ProgressBar, StackedBar } from '../../../../shared/charts';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Shape } from '../../../../shared/ui/shape/shape';
import { MU_TONES } from '../../../../shared/ui/tone/tone';
import { BriefingAction } from '../../data/agent-reports.models';

/** Local resolution of a briefing card. */
export type ActionResolution = 'open' | 'ignored' | 'applied';

/**
 * 7.8 actionable briefing card: shape + title, explanation, a small visual (target bar, wavy
 * progress or split bar) and "Ignora" / primary CTA. Once resolved it collapses to a status line
 * with "Annulla".
 */
@Component({
  selector: 'mu-agent-b-action-card',
  imports: [Card, Shape, Icon, Button, ProgressBar, StackedBar],
  template: `
    <mu-card [radius]="action().radius" [gap]="10" [class.resolved]="state() !== 'open'">
      <div class="head">
        <mu-shape [shape]="action().shape" [size]="44" [color]="shapeColors().bg" [contentColor]="shapeColors().fg">
          <mu-icon [name]="action().icon" [size]="22" />
        </mu-shape>
        <h3 class="title">{{ action().title }}</h3>
      </div>

      @if (state() === 'open') {
        <p class="body">{{ action().body }}</p>
        @switch (action().visual.kind) {
          @case ('target') {
            @let v = targetVisual()!;
            <mu-progress-bar
              [value]="v.value"
              [max]="v.max"
              [target]="v.target"
              [thickness]="12"
              [color]="v.color"
              [ariaLabel]="v.label"
            />
          }
          @case ('wavy') {
            <mu-progress-bar wavy [value]="wavyVisual()!.value" [ariaLabel]="wavyVisual()!.label" />
          }
          @case ('split') {
            <mu-stacked-bar [segments]="splitVisual()!.segments" [height]="12" [gap]="4" [ariaLabel]="splitVisual()!.label" />
          }
        }
        <div class="actions">
          <button mu-button="tonal" [disabled]="busy()" (click)="decide.emit('ignored')">Ignora</button>
          @if (canApply()) {
            <button [mu-button]="action().ctaVariant" [disabled]="busy()" (click)="decide.emit('applied')">{{ action().cta }}</button>
          }
        </div>
      } @else {
        <div class="status" role="status">
          <mu-icon [name]="state() === 'applied' ? 'check_circle' : 'do_not_disturb_on'" [size]="20" />
          <span class="status-text">{{ state() === 'applied' ? action().appliedText : 'Ignorato: non te lo ripropongo questo mese' }}</span>
          @if (undoable()) {
            <button mu-button="text" size="xs" (click)="decide.emit('open')">Annulla</button>
          }
        </div>
      }
      @if (error(); as e) {
        <p class="error" role="alert">{{ e }}</p>
      }
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .title {
      flex: 1 1 0;
      margin: 0;
      font-size: 16px;
      line-height: normal;
      font-weight: 400;
      letter-spacing: 0.1px;
      color: var(--mu-on-surface);
    }
    .body {
      margin: 0;
      font-size: 14px;
      line-height: 20px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface-variant);
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .status {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface-variant);
    }
    .resolved .status mu-icon {
      color: var(--mu-primary);
    }
    .status-text {
      flex: 1 1 0;
    }
    .error {
      margin: 0;
      font-size: 12px;
      letter-spacing: 0.3px;
      color: var(--mu-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentBActionCard {
  /** Card content. */
  readonly action = input.required<BriefingAction>();
  /** Resolution state, owned by the parent. */
  readonly state = input<ActionResolution>('open');
  /** A decision is being saved: buttons are disabled. */
  readonly busy = input(false);
  /** Show "Annulla" once resolved (only for decisions that are not saved on the server). */
  readonly undoable = input(true);
  /** Show the primary CTA (hidden without `agent.approve`). */
  readonly canApply = input(true);
  /** Error of the last decision, shown under the card's actions. */
  readonly error = input<string | null>(null);
  /** The person chose "Ignora" (`ignored`), the CTA (`applied`) or "Annulla" (`open`). */
  readonly decide = output<ActionResolution>();

  protected readonly shapeColors = computed(() => {
    const a = this.action();
    const t = MU_TONES[a.tone];
    return { bg: t.container, fg: a.iconColor ?? (a.tone === 'secondary' ? t.onContainer : t.strong) };
  });

  protected readonly targetVisual = computed(() => {
    const v = this.action().visual;
    return v.kind === 'target' ? v : null;
  });
  protected readonly wavyVisual = computed(() => {
    const v = this.action().visual;
    return v.kind === 'wavy' ? v : null;
  });
  protected readonly splitVisual = computed(() => {
    const v = this.action().visual;
    return v.kind === 'split' ? v : null;
  });
}
