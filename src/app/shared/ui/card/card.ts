import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MU_TONES, MuTone, soften } from '../tone/tone';

export type CardTone =
  | 'surface'
  | 'low'
  | 'high'
  | 'highest'
  | 'lowest'
  | 'bright'
  | 'outlined'
  | Exclude<MuTone, 'neutral'>;

export type CardRadius = 16 | 20 | 24 | 28 | 32 | 36 | 40;

const SURFACES: Partial<Record<CardTone, string>> = {
  surface: 'var(--mu-surface-container)',
  low: 'var(--mu-surface-container-low)',
  high: 'var(--mu-surface-container-high)',
  highest: 'var(--mu-surface-container-highest)',
  lowest: 'var(--mu-surface-container-lowest)',
  bright: 'var(--mu-surface)',
  outlined: 'transparent',
};

/**
 * Surface container used for every card in the mockups. It is a flex column with a gap, so
 * children stack with the mockup spacing without extra wrappers.
 *
 * Tones (background / text):
 * - `surface` #F3EDF7 (default, "Plan Card", "Allocation Card"), `low` #F7F2FA, `high` #ECE6F0,
 *   `highest` #E6E0E9, `lowest` white, `bright` #FEF7FF, `outlined` transparent + 1px outline-variant
 * - `primary` #EADDFF/#21005D (hero cards), `secondary` #E8DEF8, `tertiary` #FFD8E4 (agent card),
 *   `success` #C8EFC0, `warning` #FFDDB8, `error` #F9DEDC, `inverse` #322F35/#F5EFF7 (8.2 hero)
 * - `soft` renders the tone at 60% (6.1 goal cards `#C8EFC099`)
 *
 * Common mockup combos: hero `tone="primary" [radius]="36" [padding]="22"`; content card
 * default (`surface`, 28, 20); stat/notice `[radius]="24" [padding]="16"`.
 *
 * Interactive: put the attribute on `<a routerLink>` or `<button (click)>` to get a state layer,
 * focus ring and a spring press.
 *
 * @example
 * <mu-card tone="primary" [radius]="36" [padding]="22">…</mu-card>
 * <mu-card [gap]="16">…</mu-card>
 * <a mu-card routerLink="/agente/report" tone="tertiary" direction="row" align="center">…</a>
 * <mu-card tone="success" soft [radius]="32">…</mu-card>
 */
@Component({
  selector: 'mu-card, a[mu-card], button[mu-card]',
  template: `<ng-content />`,
  styleUrl: './card.scss',
  host: {
    class: 'mu-card',
    '[class.row]': 'direction() === "row"',
    '[class.outlined]': 'tone() === "outlined"',
    '[style.--_bg]': 'colors().bg',
    '[style.--_fg]': 'colors().fg',
    '[style.--_radius.px]': 'radius()',
    '[style.--_padding.px]': 'padding()',
    '[style.--_gap.px]': 'gap()',
    '[style.align-items]': 'align()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Card {
  /** Background tone. Default `surface` (surface-container #F3EDF7). */
  readonly tone = input<CardTone>('surface');
  /** Render the tone at 60% opacity. */
  readonly soft = input(false, { transform: booleanAttribute });
  /** Corner radius in px. Default 28. */
  readonly radius = input<CardRadius | number>(28);
  /** Inner padding in px. Default 20 (mockups: 12, 16, 18, 20, 22, 24). */
  readonly padding = input(20);
  /** Gap between children in px. Default 14. */
  readonly gap = input(14);
  /** Stack direction. Default `column`. */
  readonly direction = input<'column' | 'row'>('column');
  /** Cross-axis alignment (CSS `align-items`). Default `stretch`. */
  readonly align = input<'stretch' | 'center' | 'flex-start' | 'flex-end'>('stretch');

  protected readonly colors = computed(() => {
    const tone = this.tone();
    const surface = SURFACES[tone];
    const base = surface
      ? { bg: surface, fg: 'var(--mu-on-surface)' }
      : { bg: MU_TONES[tone as MuTone].container, fg: MU_TONES[tone as MuTone].onContainer };
    return this.soft() && base.bg !== 'transparent' ? { bg: soften(base.bg, 60), fg: base.fg } : base;
  });
}
