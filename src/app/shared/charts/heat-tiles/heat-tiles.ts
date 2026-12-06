import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatNumber } from '../core/chart-format';
import { injectChartEntrance } from '../core/entrance';

/** One labelled tile. */
export interface HeatTile {
  /** Small caption, e.g. the month `gen`. */
  label: string;
  /** Numeric value used to pick the colour. */
  value: number;
  /** Displayed value, e.g. `+1,8`. Default: signed Italian number. */
  display?: string;
}

/** Background + text colour of a tile. */
export interface HeatTileColors {
  background: string;
  color: string;
}

/**
 * Default diverging scale for monthly returns in % (2.3 "Rendimenti mensili"):
 * > 2 → primary, ≥ 1 → light primary, ≥ 0 → primary container,
 * > −3 → error container, otherwise → error.
 */
export function returnHeatScale(value: number): HeatTileColors {
  if (value > 2) return { background: 'var(--mu-primary)', color: 'var(--mu-on-primary)' };
  if (value >= 1) return { background: 'var(--mu-primary-light)', color: 'var(--mu-on-surface)' };
  if (value >= 0) return { background: 'var(--mu-primary-container)', color: 'var(--mu-on-surface)' };
  if (value > -3) return { background: 'var(--mu-error-container)', color: 'var(--mu-on-surface)' };
  return { background: 'var(--mu-error)', color: 'var(--mu-on-error)' };
}

/**
 * Calendar-style heatmap of labelled tiles, coloured by value (2.3 "Rendimenti mensili",
 * 12 months in 4 columns). Pass your own `scale` for other meanings.
 *
 * @example
 * <mu-heat-tiles [tiles]="[
 *   { label: 'gen', value: 1.8 }, { label: 'feb', value: -0.6 }, { label: 'mar', value: 2.4 }, …
 * ]" />
 */
@Component({
  selector: 'mu-heat-tiles',
  template: `
    @for (t of drawn(); track $index) {
      <div
        class="mu-tiles__tile"
        role="listitem"
        [style.background]="t.colors.background"
        [style.color]="t.colors.color"
        [style.border-radius.px]="radius()"
        [style.animation-delay.ms]="$index * 30"
      >
        <span class="mu-label-s">{{ t.label }}</span>
        <span class="mu-title-s">{{ t.text }}</span>
      </div>
    }
  `,
  styleUrl: './heat-tiles.scss',
  host: {
    role: 'list',
    '[attr.aria-label]': 'ariaLabel() ?? null',
    '[style.grid-template-columns]': '"repeat(" + columns() + ", minmax(0, 1fr))"',
    '[style.gap.px]': 'gap()',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeatTiles {
  protected readonly enter = injectChartEntrance();

  /** Tiles in reading order. */
  readonly tiles = input.required<readonly HeatTile[]>();
  /** Number of columns. */
  readonly columns = input(4);
  /** Gap in px. */
  readonly gap = input(6);
  /** Tile corner radius in px. */
  readonly radius = input(16);
  /** Value → colours mapping. Default: `returnHeatScale` (monthly returns in %). */
  readonly scale = input<(value: number) => HeatTileColors>(returnHeatScale);
  /** Accessible name of the list, e.g. "Rendimenti mensili 2025". */
  readonly ariaLabel = input<string | undefined>(undefined);

  protected readonly drawn = computed(() =>
    this.tiles().map((t) => ({
      label: t.label,
      text: t.display ?? `${t.value > 0 ? '+' : ''}${formatNumber(t.value)}`,
      colors: this.scale()(t.value),
    })),
  );
}
