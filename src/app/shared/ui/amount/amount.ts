import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { splitAmount } from '../../format/format';
import { MU_TEXT_TONES, MuTextTone } from '../tone/tone';

export type AmountSize = 'xl' | 'l' | 'm' | 's' | 'xs' | 'xxs';

const SIZES: Record<AmountSize, { px: number; tracking: number }> = {
  xl: { px: 44, tracking: -1 },
  l: { px: 40, tracking: -1 },
  m: { px: 36, tracking: -0.5 },
  s: { px: 32, tracking: -0.5 },
  xs: { px: 28, tracking: -0.3 },
  xxs: { px: 24, tracking: 0 },
};

/**
 * Big money figure. With `decimals="split"` the cents are rendered smaller and lighter, like the
 * 2.1 hero "€ 12.480,35" (40px bold + 22px medium at 67% opacity).
 *
 * Sizes: `xl` 44px, `l` 40px (default), `m` 36px, `s` 32px, `xs` 28px, `xxs` 24px — all bold.
 * Colour is inherited (so it follows the card's on-container colour) unless `tone` is set.
 *
 * @example
 * <mu-amount [value]="12480.35" decimals="split" />            <!-- € 12.480 ,35 -->
 * <mu-amount [value]="12522.7" size="xl" decimals="inline" />  <!-- € 12.522,70 -->
 * <mu-amount [value]="1280" size="m" signed tone="default" />  <!-- +€ 1.280 -->
 *
 * While "Nascondi importi" is on it renders `€ ••••` (see `shared/format/privacy.ts`).
 */
@Component({
  selector: 'mu-amount',
  template: `
    <span class="main">{{ parts().prefix }}{{ parts().integer }}</span>
    @if (parts().fraction) {
      <span class="fraction" [class.split]="decimals() === 'split'">{{ parts().fraction }}</span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: baseline;
      white-space: nowrap;
      font-size: var(--_px);
      line-height: 1.15;
      font-weight: 700;
      letter-spacing: var(--_tracking);
      color: var(--mu-amount-color, inherit);
      font-variant-numeric: tabular-nums;
    }
    .fraction.split {
      margin-left: 2px;
      font-size: 0.55em;
      font-weight: 500;
      letter-spacing: 0;
      opacity: 0.67;
    }
  `,
  host: {
    '[style.--_px.px]': 'sz().px',
    '[style.--_tracking.px]': 'sz().tracking',
    '[style.--mu-amount-color]': 'color()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Amount {
  /** Amount in euro. */
  readonly value = input.required<number>();
  /** Visual size. Default `l` (40px). */
  readonly sizeName = input<AmountSize>('l', { alias: 'size' });
  /** `split` (small cents), `inline` (same size) or `none` (rounded). Default `none`. */
  readonly decimals = input<'split' | 'inline' | 'none'>('none');
  /** Show `+` for positive values. */
  readonly signed = input(false, { transform: booleanAttribute });
  /** € position. Default `prefix`. */
  readonly symbol = input<'prefix' | 'none'>('prefix');
  /** Keep the figure visible while "Nascondi importi" is on (public market prices). */
  readonly reveal = input(false, { transform: booleanAttribute });
  /** Text colour. Default inherits. */
  readonly tone = input<MuTextTone>('inherit');

  protected readonly sz = computed(() => SIZES[this.sizeName()]);

  protected readonly parts = computed(() =>
    splitAmount(this.value(), {
      decimals: this.decimals() === 'none' ? 0 : 2,
      signed: this.signed(),
      symbol: this.symbol(),
      reveal: this.reveal(),
    }),
  );
  protected readonly color = computed(() => (this.tone() === 'inherit' ? null : MU_TEXT_TONES[this.tone()]));
}
