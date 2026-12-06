import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MU_TEXT_TONES, MuTextTone } from '../tone/tone';

/**
 * Label on the left, value on the right ("Key" / "Row" layers with a spacer): breakdown rows,
 * owners lists, totals.
 *
 * Sizes:
 * - `m` (default): 14px regular label · 14px semibold value (5.3 "Già pagati € 462", 8.2 owners)
 * - `s`: 12px variant label · 12px semibold value (compact meta rows)
 * - `total`: 16px semibold label · 24px bold value (3.6 "Totale investito € 1.308,74")
 *
 * `[leading]` slot for a colour dot or icon; `[value]` slot for custom value content (badge…).
 * Colours inherit from the surrounding card unless `labelTone` / `valueTone` are set.
 *
 * @example
 * <mu-key-value label="Già pagati" value="€ 462">
 *   <span leading class="dot" style="background: var(--mu-primary)"></span>
 * </mu-key-value>
 * <mu-key-value label="Costi ETF (TER)" value="−€ 31" valueTone="error" />
 * <mu-key-value size="total" label="Totale investito" [value]="1308.74 | euro: { decimals: 2 }" />
 */
@Component({
  selector: 'mu-key-value',
  template: `
    <ng-content select="[leading]" />
    <span class="label" [style.color]="labelColor()">{{ label() }}<ng-content select="[label]" /></span>
    <span class="value" [style.color]="valueColor()">{{ value() }}<ng-content select="[value]" /></span>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      min-width: 0;
    }
    .label {
      flex: 1 1 0;
      min-width: 0;
      font-size: 14px;
      line-height: 20px;
      letter-spacing: 0.2px;
    }
    .value {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 14px;
      line-height: 20px;
      font-weight: 600;
      letter-spacing: 0.1px;
      white-space: nowrap;
      text-align: right;
    }
    :host(.s) .label {
      font-size: 12px;
      line-height: 16px;
      letter-spacing: 0.3px;
      color: var(--mu-on-surface-variant);
    }
    :host(.s) .value {
      font-size: 12px;
      line-height: 16px;
      letter-spacing: 0.4px;
    }
    :host(.total) .label {
      font-size: 16px;
      font-weight: 600;
      letter-spacing: 0.1px;
    }
    :host(.total) .value {
      font-size: 24px;
      line-height: 1.2;
      font-weight: 700;
      letter-spacing: 0;
    }
  `,
  host: {
    '[class]': 'size()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KeyValue {
  /** Left label. */
  readonly label = input('');
  /** Right value (pre-formatted). */
  readonly value = input('');
  /** `m` (default), `s` or `total`. */
  readonly size = input<'m' | 's' | 'total'>('m');
  /** Label colour override. */
  readonly labelTone = input<MuTextTone | undefined>(undefined);
  /** Value colour override. */
  readonly valueTone = input<MuTextTone | undefined>(undefined);

  protected readonly labelColor = computed(() => (this.labelTone() ? MU_TEXT_TONES[this.labelTone()!] : null));
  protected readonly valueColor = computed(() => (this.valueTone() ? MU_TEXT_TONES[this.valueTone()!] : null));
}
