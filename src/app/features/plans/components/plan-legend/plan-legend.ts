import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export interface PlanLegendItem {
  label: string;
  /** Pre-formatted value, e.g. "44%". */
  value: string;
  color: string;
}

/**
 * Compact legend used next to plan donuts (4.1, 4.5): 10px dot · 12px label · 14px semibold value.
 * Text colour is inherited from the card (on-primary-container on hero cards).
 */
@Component({
  selector: 'mu-plan-legend',
  template: `
    <ul class="list" [style.gap.px]="gap()">
      @for (item of items(); track item.label) {
        <li class="key">
          <span class="dot" [style.background]="item.color" aria-hidden="true"></span>
          <span class="label">{{ item.label }}</span>
          <span class="value">{{ item.value }}</span>
        </li>
      }
    </ul>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
      color: inherit;
    }
    .list {
      display: flex;
      flex-direction: column;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .key {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .dot {
      flex-shrink: 0;
      width: 10px;
      height: 10px;
      border-radius: 50%;
    }
    .label {
      flex: 1 1 0;
      min-width: 0;
      font-size: 12px;
      line-height: normal;
      letter-spacing: 0.3px;
    }
    .value {
      font-size: 14px;
      line-height: normal;
      font-weight: 600;
      letter-spacing: 0.1px;
      white-space: nowrap;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanLegend {
  readonly items = input.required<readonly PlanLegendItem[]>();
  /** Row gap in px (4.1: 8, 4.5: 6). */
  readonly gap = input(8);
}
