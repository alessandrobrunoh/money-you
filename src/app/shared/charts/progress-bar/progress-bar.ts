import {
  ChangeDetectionStrategy,
  Component,
  booleanAttribute,
  computed,
  effect,
  input,
  signal,
} from '@angular/core';
import { formatPercent } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';
import { clamp, wavePath } from '../core/geometry';
import { injectHostWidth, prefersReducedMotion } from '../core/host-width';

/**
 * Linear determinate progress (M3 / M3 Expressive): active indicator, gap, track and
 * stop dot. Flat or `wavy`, optional target tick. Fills the width of its container.
 *
 * Mockup recipes:
 * - hero wave (2.1 "Mancano 110 €", 6.1 goals): `wavy` (thickness 4, height 12)
 * - full wave, no track (1.4 password strength, 3.6 step): `wavy [value]="100"`
 * - thick bar with target (2.2 "Attuale vs target"): `[thickness]="12" [target]="82"`
 * - exposure bars (2.4): `[thickness]="12" trackColor="var(--mu-tint-track)"`
 * - mini bars under list rows (2.2, 2.4, 5.1): `[thickness]="4"` or `6`, `[stop]="false"`
 * - bare bar, no track (2.3 "Chi ha fatto il rendimento"): `hideTrack`
 *
 * @example
 * <mu-progress-bar [value]="89" wavy ariaLabel="Piano di dicembre" />
 * <mu-progress-bar [value]="82" [target]="83" [thickness]="12" trackColor="var(--mu-tint-glass)" />
 * <mu-progress-bar [value]="65" [thickness]="4" color="var(--mu-success)" [stop]="false" />
 */
@Component({
  selector: 'mu-progress-bar',
  templateUrl: './progress-bar.html',
  styleUrl: './progress-bar.scss',
  host: {
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    '[attr.aria-valuenow]': 'fraction() * 100',
    '[attr.aria-valuetext]': 'text()',
    '[attr.aria-label]': 'ariaLabel() ?? null',
    '[style.height.px]': 'height()',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgressBar {
  protected readonly enter = injectChartEntrance();

  /** Current value, between 0 and `max`. */
  readonly value = input.required<number>();
  /** Full-scale value. */
  readonly max = input(100);
  /** Indicator thickness in px (also the track thickness). Mockups: 4, 6, 8, 10, 12. */
  readonly thickness = input(4);
  /** Indicator colour. */
  readonly color = input('var(--mu-primary)');
  /** Track colour. On tinted cards use `var(--mu-tint-track)` or `var(--mu-tint-glass)` (they adapt to dark mode). */
  readonly trackColor = input('var(--mu-secondary-container)');
  /** Hide the track (and stop dot): only the indicator is drawn. */
  readonly hideTrack = input(false, { transform: booleanAttribute });
  /** Gap in px between indicator and track. */
  readonly gap = input(4);
  /** Show the M3 stop dot at the end of the track. */
  readonly stop = input(true, { transform: booleanAttribute });
  /** Stop dot colour. Default: the indicator colour. */
  readonly stopColor = input<string | undefined>(undefined);
  /** Corner radius of flat bars in px. Default: fully rounded (thickness / 2). */
  readonly radius = input<number | undefined>(undefined);
  /** Optional target (same unit as `value`), drawn as a vertical tick taller than the bar. */
  readonly target = input<number | undefined>(undefined);
  /** Target tick colour. */
  readonly targetColor = input('var(--mu-on-surface)');
  /** Wavy indicator (M3 Expressive). The track stays flat. */
  readonly wavy = input(false, { transform: booleanAttribute });
  /** Wave amplitude in px. */
  readonly amplitude = input(3);
  /** Wavelength in px. */
  readonly wavelength = input(40);
  /** Animate the wave (travels right). Ignored with reduced motion. */
  readonly animated = input(false, { transform: booleanAttribute });
  /** Accessible name, e.g. "Piano di dicembre". */
  readonly ariaLabel = input<string | undefined>(undefined);
  /** Accessible value text. Default: the percentage. */
  readonly valueText = input<string | undefined>(undefined);

  private readonly width = injectHostWidth();
  private readonly phase = signal(0);

  protected readonly fraction = computed(() => (this.max() > 0 ? clamp(this.value() / this.max(), 0, 1) : 0));
  protected readonly height = computed(() => this.thickness() + (this.wavy() ? 2 * this.amplitude() : 0));
  protected readonly cy = computed(() => this.height() / 2);
  protected readonly w = computed(() => Math.max(0, this.width()));
  protected readonly rx = computed(() => this.radius() ?? this.thickness() / 2);

  /** x where the indicator ends (≥ thickness so a tiny value still shows a dot). */
  protected readonly activeEnd = computed(() => {
    const f = this.fraction();
    if (f <= 0) return 0;
    return Math.min(this.w(), Math.max(this.thickness(), f * this.w()));
  });

  protected readonly track = computed(() => {
    if (this.hideTrack() || this.fraction() >= 1) return null;
    const start = this.fraction() > 0 ? this.activeEnd() + this.gap() : 0;
    const width = this.w() - start;
    return width >= this.thickness() / 2 ? { x: start, width } : null;
  });

  protected readonly stopDot = computed(() => {
    const track = this.track();
    if (!track || !this.stop()) return null;
    const t = this.thickness();
    return { cx: this.w() - t / 2, r: Math.min(4, t) / 2 };
  });

  protected readonly wave = computed(() => {
    if (!this.wavy() || this.fraction() <= 0) return '';
    const t = this.thickness();
    const end = Math.max(t / 2 + 0.5, this.activeEnd() - t / 2);
    return wavePath(t / 2, end, this.cy(), this.amplitude(), this.wavelength(), this.phase());
  });

  protected readonly targetX = computed(() => {
    const target = this.target();
    if (target === undefined || this.max() <= 0) return null;
    return clamp(target / this.max(), 0, 1) * this.w();
  });

  protected readonly text = computed(() => this.valueText() ?? formatPercent(this.fraction() * 100));

  constructor() {
    effect((onCleanup) => {
      if (!this.animated() || !this.wavy() || prefersReducedMotion()) return;
      let frame = 0;
      let last = performance.now();
      const tick = (now: number) => {
        // ~ one wavelength every 1.6 s
        this.phase.update((p) => (p - ((now - last) / 1600) * this.wavelength()) % this.wavelength());
        last = now;
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      onCleanup(() => cancelAnimationFrame(frame));
    });
  }
}
