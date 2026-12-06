import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Sparkline } from '../../../../shared/charts';
import { formatPercent } from '../../../../shared/format';

/**
 * 2.5 market index tile: name, daily change and a 78×30 sparkline of the last daily closes.
 * Put it on an anchor: `<a mu-market-tile routerLink="/markets/btc" label="Bitcoin" …>`.
 */
@Component({
  selector: 'a[mu-market-tile]',
  imports: [Sparkline],
  template: `
    <span class="label">{{ label() }}</span>
    <span class="change" [class.down]="change() < 0">{{ changeText() }}</span>
    <mu-sparkline [values]="values()" [color]="color()" [ariaLabel]="'Andamento degli ultimi giorni ' + label()" />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
      padding: 14px;
      border-radius: 24px;
      background: var(--mu-surface-container);
      color: inherit;
      text-decoration: none;
      position: relative;
      overflow: hidden;
      transition: border-radius 200ms cubic-bezier(0.34, 1.4, 0.64, 1);
    }
    :host::after {
      content: '';
      position: absolute;
      inset: 0;
      background: var(--mu-on-surface);
      opacity: 0;
      transition: opacity 150ms;
      pointer-events: none;
    }
    :host(:hover)::after {
      opacity: 0.08;
    }
    :host(:active) {
      border-radius: 16px;
    }
    :host(:active)::after {
      opacity: 0.1;
    }
    :host(:focus-visible) {
      outline: 3px solid var(--mu-primary);
      outline-offset: 2px;
    }
    .label {
      font-size: 12px;
      line-height: 1.17;
      letter-spacing: 0.3px;
      color: var(--mu-on-surface-variant);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .change {
      font-size: 16px;
      line-height: 1.17;
      font-weight: 600;
      letter-spacing: 0.1px;
      color: var(--mu-success);
    }
    .change.down {
      color: var(--mu-error);
    }
  `,
  host: {
    '[attr.aria-label]': 'label() + ", " + changeText() + " oggi"',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarketTile {
  readonly label = input.required<string>();
  /** Daily change in %. */
  readonly change = input.required<number>();
  readonly values = input.required<number[]>();

  protected readonly changeText = computed(() => formatPercent(this.change(), { decimals: 2, signed: true }));
  protected readonly color = computed(() => (this.change() < 0 ? 'var(--mu-error)' : 'var(--mu-success)'));
}
