import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatNumber } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';

/** One stage of the funnel. */
export interface FunnelStep {
  value: number;
  /** Text after the value, e.g. "Articoli letti". Optional for the last, narrow stage. */
  label?: string;
  /** Pill colour. Default: progressively stronger purple. */
  color?: string;
  /** Text colour. Default: on-surface, white on dark default colours. */
  textColor?: string;
  /** Explicit width in % of the container (overrides the automatic log scale). */
  width?: number;
  /** Displayed value. Default: Italian-formatted `value`. */
  display?: string;
}

const DEFAULT_COLORS = [
  { bg: 'var(--mu-secondary-container)', fg: 'var(--mu-on-surface)' },
  { bg: 'var(--mu-primary-light)', fg: 'var(--mu-on-surface)' },
  { bg: 'var(--mu-primary)', fg: 'var(--mu-on-primary)' },
  { bg: 'var(--mu-tertiary)', fg: 'var(--mu-on-tertiary)' },
];

/**
 * Centred funnel of pills that narrow stage by stage (7.3 "Dal rumore a una notifica":
 * 980 → 46 → 9 → 4). Widths follow a log scale by default so a 245× drop stays readable.
 *
 * @example
 * <mu-funnel [steps]="[
 *   { value: 980, label: 'Articoli letti' },
 *   { value: 46, label: 'Sui tuoi asset' },
 *   { value: 9, label: 'Impatto ≥ medio' },
 *   { value: 4 },
 * ]" />
 */
@Component({
  selector: 'mu-funnel',
  template: `
    @for (s of drawn(); track $index) {
      <div
        class="mu-funnel__step"
        role="listitem"
        [style.width.%]="s.width"
        [style.height.px]="height()"
        [style.background]="s.bg"
        [style.color]="s.fg"
        [style.animation-delay.ms]="$index * 90"
      >
        <span class="mu-funnel__value">{{ s.display }}</span>
        @if (s.label) {
          <span class="mu-body-s">{{ s.label }}</span>
        }
      </div>
    }
  `,
  styleUrl: './funnel.scss',
  host: {
    role: 'list',
    '[attr.aria-label]': 'ariaLabel() ?? null',
    '[style.gap.px]': 'gap()',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Funnel {
  protected readonly enter = injectChartEntrance();

  /** Stages, widest first. */
  readonly steps = input.required<readonly FunnelStep[]>();
  /** Pill height in px. */
  readonly height = input(48);
  /** Vertical gap in px. */
  readonly gap = input(10);
  /** Narrowest automatic width, in % of the container. */
  readonly minWidth = input(22);
  /** Accessible name of the list. */
  readonly ariaLabel = input<string | undefined>(undefined);

  protected readonly drawn = computed(() => {
    const steps = this.steps();
    const logs = steps.map((s) => Math.log(Math.max(1, s.value)));
    const hi = Math.max(...logs);
    const lo = Math.min(...logs);
    const min = this.minWidth();
    return steps.map((s, i) => {
      const auto = hi === lo ? 100 : min + ((logs[i] - lo) / (hi - lo)) * (100 - min);
      const palette = DEFAULT_COLORS[Math.min(i, DEFAULT_COLORS.length - 1)];
      return {
        width: s.width ?? auto,
        bg: s.color ?? palette.bg,
        fg: s.textColor ?? (s.color ? 'var(--mu-on-surface)' : palette.fg),
        display: s.display ?? formatNumber(s.value),
        label: s.label,
      };
    });
  });
}
