import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { LineChart, LineSeries } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Shape } from '../../../../shared/ui/shape/shape';
import { MASK, maskAmount } from '../mask';

/**
 * 2.1 "Wealth Hero": net worth with split cents, monthly change chip, adherence cookie and
 * 12-month trend. Amounts are masked while `hidden` is on.
 */
@Component({
  selector: 'mu-wealth-hero',
  imports: [Amount, Card, Icon, LineChart, Shape],
  template: `
    <mu-card tone="primary" [radius]="36" [padding]="22">
      <div class="row">
        <div class="text">
          <span class="mu-title-s">Patrimonio</span>
          @if (hidden()) {
            <span class="masked" aria-label="Importo nascosto">€ {{ mask }}</span>
          } @else {
            <mu-amount [value]="total()" decimals="split" />
          }
          <span class="change">
            <mu-icon [name]="delta() >= 0 ? 'trending_up' : 'trending_down'" [size]="18"
                     [color]="delta() >= 0 ? 'var(--mu-success)' : 'var(--mu-error)'" />
            {{ deltaText() }} questo mese
          </span>
        </div>
        <mu-shape shape="cookie" [size]="84" color="var(--mu-primary)" contentColor="var(--mu-on-primary)"
                  role="img" [attr.aria-label]="adherenceLabel()">
          <span class="score">{{ adherenceText() }}</span>
          <span class="mu-label-s">aderenza</span>
        </mu-shape>
      </div>
      <mu-line-chart [height]="64" [series]="series()" ariaLabel="Andamento del patrimonio negli ultimi 12 mesi" />
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
    .row {
      display: flex;
      gap: 12px;
      align-items: flex-start;
    }
    .text {
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
    }
    .masked {
      font-size: 40px;
      line-height: 1.15;
      font-weight: 700;
      letter-spacing: 2px;
    }
    .change {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 6px 12px 6px 8px;
      border-radius: 12px;
      background: rgb(255 255 255 / 60%);
      font-size: 12px;
      line-height: 16px;
      font-weight: 600;
      letter-spacing: 0.4px;
      white-space: nowrap;
    }
    .score {
      font-size: 24px;
      line-height: 1.2;
      font-weight: 600;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WealthHero {
  readonly total = input.required<number>();
  readonly delta = input.required<number>();
  /** Plan adherence 0–100, or `null` when the account has no active plan (shown as "—"). */
  readonly adherence = input.required<number | null>();
  readonly history = input.required<number[]>();
  readonly hidden = input(false);

  protected readonly mask = MASK;
  protected readonly adherenceText = computed(() => {
    const a = this.adherence();
    return a === null ? '—' : String(Math.round(a));
  });
  protected readonly adherenceLabel = computed(() => {
    const a = this.adherence();
    return a === null ? 'Nessun piano attivo' : `Aderenza al piano ${Math.round(a)} su 100`;
  });
  protected readonly deltaText = computed(() => maskAmount(formatEuro(Math.abs(this.delta())), this.hidden()));
  protected readonly series = computed<LineSeries[]>(() => [
    { values: this.history(), area: true, endDot: true, label: 'Patrimonio' },
  ]);
}
