import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatAdherence } from '../../../../core/data/portfolio-store';
import { PortfolioPeriodDto } from '../../../../core/data/portfolio.models';
import { LineChart, LineSeries } from '../../../../shared/charts';
import { formatEuro, formatPercent } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Shape } from '../../../../shared/ui/shape/shape';
import { MASK, maskAmount } from '../mask';

/**
 * 2.1 "Wealth Hero": net worth with split cents, this month's change (deposits included) and the market part of it,
 * the adherence cookie (opens Statistiche) and the 12-month trend. Every figure is the server's (`summary.month`,
 * `adherencePct`): nothing is recomputed here. Amounts are masked while `hidden` is on.
 */
@Component({
  selector: 'mu-wealth-hero',
  imports: [Amount, Card, Icon, LineChart, RouterLink, Shape],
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
          @if (month(); as m) {
            <span class="change">
              <mu-icon [name]="m.change >= 0 ? 'north_east' : 'south_east'" [size]="18" />
              {{ changeText() }} da inizio mese
            </span>
            <!-- change = market + money paid in: say both, so the two numbers never look like a contradiction -->
            <span class="gain mu-body-s">
              <span class="nowrap">mercato
                <span class="gain-value" [class.up]="m.gain > 0" [class.down]="m.gain < 0">{{ gainText() }}</span></span>
              · <span class="nowrap">versati {{ paidText() }}</span>
            </span>
          }
        </div>
        <a class="adherence" routerLink="/stats" fragment="aderenza" [attr.aria-label]="adherenceLabel()">
          <mu-shape shape="cookie" [size]="84" color="var(--mu-primary)" contentColor="var(--mu-on-primary)">
            <span class="score">{{ adherenceText() }}</span>
            <span class="mu-label-s">aderenza</span>
          </mu-shape>
        </a>
      </div>
      <mu-line-chart [height]="64" [series]="series()" ariaLabel="Andamento del patrimonio negli ultimi 12 mesi" />
    </mu-card>
  `,
  styles: `
    @use '../../../../shared/ui/state-layer/state-layer' as sl;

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
      background: var(--mu-tint-glass);
      font-size: 12px;
      line-height: 16px;
      font-weight: 600;
      letter-spacing: 0.4px;
      white-space: nowrap;
    }
    .gain {
      padding-inline-start: 4px;
      color: var(--mu-on-primary-container);
      opacity: 0.86;
    }
    .nowrap {
      white-space: nowrap;
    }
    .gain-value {
      font-weight: 600;
      &.up {
        color: var(--mu-success);
      }
      &.down {
        color: var(--mu-error);
      }
    }
    .adherence {
      flex-shrink: 0;
      border-radius: 50%;
      color: inherit;
      text-decoration: none;
      transition: transform var(--mu-dur-short) var(--mu-ease-standard);
      &:active {
        transform: scale(0.95);
      }
      &:focus-visible {
        outline: 3px solid var(--mu-primary);
        outline-offset: 2px;
      }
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
  /** This calendar month (`summary.month`); `null` hides the change line (no closed month yet). */
  readonly month = input<PortfolioPeriodDto | null>(null);
  /** Plan adherence 0–100 with one decimal, or `null` when the account has no active plan (shown as "—"). */
  readonly adherence = input.required<number | null>();
  readonly history = input.required<number[]>();
  readonly hidden = input(false);

  protected readonly mask = MASK;
  protected readonly adherenceText = computed(() => {
    const a = this.adherence();
    return a === null ? '—' : formatAdherence(a);
  });
  protected readonly adherenceLabel = computed(() => {
    const a = this.adherence();
    return a === null
      ? 'Nessun piano attivo. Apri le statistiche'
      : `Aderenza al piano ${formatAdherence(a)} su 100. Apri le statistiche`;
  });
  protected readonly changeText = computed(() =>
    maskAmount(formatEuro(this.month()?.change ?? 0, { signed: true }), this.hidden()),
  );
  protected readonly gainText = computed(() => {
    const m = this.month();
    if (!m) return '';
    const pct = formatPercent(m.returnPct, { signed: true });
    return `${maskAmount(formatEuro(m.gain, { signed: true }), this.hidden())} (${pct})`;
  });
  protected readonly paidText = computed(() =>
    maskAmount(formatEuro(this.month()?.contributions ?? 0), this.hidden()),
  );
  protected readonly series = computed<LineSeries[]>(() => [
    { values: this.history(), area: true, endDot: true, label: 'Patrimonio' },
  ]);
}
