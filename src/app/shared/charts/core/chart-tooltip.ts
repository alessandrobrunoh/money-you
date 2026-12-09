import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TooltipView } from './scrub';

/**
 * M3 plain tooltip (inverse surface) used by the line and bar charts while scrubbing: a title (the date) and one row
 * per series. Positioned by the chart at `view.x`, above the plot; purely visual (the chart owns the live region).
 */
@Component({
  selector: 'mu-chart-tooltip',
  template: `
    @let v = view();
    <div class="tip" [class]="'tip--' + v.align" [style.left.px]="v.x">
      @if (v.title) {
        <span class="title">{{ v.title }}</span>
      }
      @for (r of v.rows; track $index) {
        <span class="row">
          @if (v.rows.length > 1 || r.label) {
            <span class="mark" [class.dashed]="r.dashed" [style.--c]="r.color"></span>
            <span class="label">{{ r.label }}</span>
          }
          <span class="value">{{ r.value }}</span>
        </span>
      }
    </div>
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0 0 auto 0;
      height: 0;
      pointer-events: none;
      z-index: 2;
    }
    .tip {
      position: absolute;
      bottom: 8px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 96px;
      max-width: min(240px, 90vw);
      padding: 8px 12px;
      border-radius: var(--mu-radius-s, 8px);
      background: var(--mu-inverse-surface);
      color: var(--mu-inverse-on-surface);
      box-shadow: var(--mu-elevation-2, none);
      font-size: 12px;
      line-height: 16px;
      letter-spacing: 0.4px;
      white-space: nowrap;
    }
    .tip--center {
      transform: translateX(-50%);
    }
    .tip--start {
      transform: translateX(-16px);
    }
    .tip--end {
      transform: translateX(calc(-100% + 16px));
    }
    .title {
      font-weight: 600;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .mark {
      flex: none;
      width: 12px;
      height: 0;
      border-top: 3px solid var(--c);
      border-radius: 2px;
    }
    .mark.dashed {
      border-top-style: dashed;
    }
    .label {
      flex: 1;
      opacity: 0.8;
    }
    .value {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChartTooltip {
  readonly view = input.required<TooltipView>();
}
