import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { Shape } from '../../../../shared/ui/shape/shape';
import { MU_TONES, MuTone } from '../../../../shared/ui/tone/tone';
import { RuleBlock, RuleStep } from '../../data/agent-b-automation.mock';

const STEP_TONES: Record<RuleStep, MuTone> = { when: 'warning', do: 'primary', notify: 'tertiary' };

/**
 * 7.11 parsed rule block (QUANDO / FA / AVVISA): tinted container, white expressive shape with
 * the step icon, label + title + detail, and an edit button. Stack them in a 4px-gap column; the
 * host gets 28px outer / 6px inner corners from its position.
 */
@Component({
  selector: 'mu-agent-b-rule-block',
  imports: [Shape, Icon, IconButton],
  template: `
    <mu-shape [shape]="block().shape" [size]="44" color="var(--mu-surface-container-lowest)" [contentColor]="colors().fg">
      <mu-icon [name]="block().icon" [size]="22" />
    </mu-shape>
    <div class="text">
      <span class="label">{{ block().label }}</span>
      <span class="title">{{ block().title }}</span>
      <span class="detail">{{ block().detail }}</span>
    </div>
    <button
      mu-icon-button="tonal"
      icon="edit"
      [size]="36"
      [iconSize]="18"
      [label]="'Modifica ' + block().label.toLowerCase()"
      (click)="edit.emit()"
    ></button>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 16px;
      border-radius: 6px;
      background: var(--_bg);
      color: var(--_fg);
    }
    :host(:first-child) {
      border-top-left-radius: 28px;
      border-top-right-radius: 28px;
    }
    :host(:last-child) {
      border-bottom-left-radius: 28px;
      border-bottom-right-radius: 28px;
    }
    .text {
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
      line-height: normal;
    }
    .label {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.4px;
    }
    .title {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 0.1px;
    }
    .detail {
      font-size: 12px;
      letter-spacing: 0.3px;
    }
  `,
  host: {
    '[style.--_bg]': 'colors().bg',
    '[style.--_fg]': 'colors().fg',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentBRuleBlock {
  /** Block content. */
  readonly block = input.required<RuleBlock>();
  /** Edit button pressed. */
  readonly edit = output<void>();

  protected readonly colors = computed(() => {
    const t = MU_TONES[STEP_TONES[this.block().step]];
    return { bg: t.container, fg: t.onContainer };
  });
}
