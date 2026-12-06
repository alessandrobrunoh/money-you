import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input } from '@angular/core';
import { formatNumber } from '../core/chart-format';
import { LineChart, LineSeries } from '../line-chart/line-chart';

/**
 * Tiny trend line for tiles and list rows (2.5 market tiles: 78×30, 2px line, end dot).
 * Thin wrapper around `mu-line-chart` with tile-friendly defaults.
 *
 * @example
 * <mu-sparkline [values]="[12, 15, 13, 17, 18, 19]" color="var(--mu-success)" />
 * <mu-sparkline [values]="btc" color="var(--mu-error)" [width]="120" [height]="36" area />
 */
@Component({
  selector: 'mu-sparkline',
  imports: [LineChart],
  template: `
    <mu-line-chart [series]="series()" [height]="height()" [dotRing]="dotRing()" [ariaLabel]="label()" />
  `,
  styles: `
    :host {
      display: block;
      flex-shrink: 0;
    }
  `,
  host: {
    '[style.width]': 'width() ? width() + "px" : "100%"',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Sparkline {
  /** Data points, oldest first. */
  readonly values = input.required<readonly number[]>();
  /** Line colour — usually `var(--mu-success)` / `var(--mu-error)` for up / down. */
  readonly color = input('var(--mu-primary)');
  /** Width in px. `undefined` = fill the container. */
  readonly width = input<number | undefined>(78);
  /** Height in px. */
  readonly height = input(30);
  /** Line width in px. */
  readonly strokeWidth = input(2);
  /** Show the end dot. */
  readonly endDot = input(true, { transform: booleanAttribute });
  /** Gradient area under the line. */
  readonly area = input(false, { transform: booleanAttribute });
  /** Ring colour around the end dot (match the tile background if needed). */
  readonly dotRing = input('var(--mu-surface)');
  /** Accessible description. Default: "Andamento da X a Y". */
  readonly ariaLabel = input<string | undefined>(undefined);

  protected readonly series = computed<LineSeries[]>(() => [
    {
      values: this.values(),
      color: this.color(),
      width: this.strokeWidth(),
      endDot: this.endDot(),
      area: this.area(),
    },
  ]);

  protected readonly label = computed(() => {
    const v = this.values();
    return this.ariaLabel() ?? (v.length ? `Andamento da ${formatNumber(v[0])} a ${formatNumber(v[v.length - 1])}` : '');
  });
}
