import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { MU_TONES, MuTone, soften } from '../tone/tone';

export type BadgeTone = MuTone | 'glass';

/**
 * Small status tag ("Attivo", "−2,4 pt", "In ritardo di 2 mesi", "ALTO", "BOZZA") or count badge
 * ("3", "3 di 4 ok", "€ 820/mese" next to section titles).
 *
 * - `tag` (default): 4px 10px padding, 8px radius, 12px semibold. Soft container colours
 *   (`success` → #C8EFC0 / #0A2E0D); `filled` uses the strong colour with white text
 *   (`warning` filled → #8B5000, 6.1 "In ritardo di 2 mesi"). `glass` = translucent white on
 *   coloured cards (4.1 "BOZZA"). A leading `icon` (16px, strong colour) tightens the left padding.
 * - `count`: 2px 8px padding, 10px radius, secondary container (#E8DEF8 / #1D192B).
 * - `size="s"`: 3px 8px, 11px text (8.4 role tags).
 *
 * Text is projected, so pipes work: `<mu-badge tone="error">{{ -2.4 | pts }}</mu-badge>`.
 *
 * @example
 * <mu-badge tone="success">Attivo</mu-badge>
 * <mu-badge tone="error">−2,4 pt</mu-badge>
 * <mu-badge tone="primary" filled icon="check_circle">ATTIVO</mu-badge>
 * <mu-badge tone="success" icon="sync">4 min fa</mu-badge>
 * <mu-badge tone="error" filled icon="priority_high" [radius]="10">ALTO</mu-badge>
 * <mu-badge variant="count">3</mu-badge>
 */
@Component({
  selector: 'mu-badge',
  imports: [Icon],
  template: `
    @if (icon()) {
      <mu-icon [name]="icon()!" [size]="iconSize()" [color]="colors().icon" [filled]="iconFilled()" />
    }
    <ng-content />
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
      box-sizing: border-box;
      padding: 4px 10px;
      border-radius: var(--_radius);
      background: var(--_bg);
      color: var(--_fg);
      font-size: 12px;
      line-height: 16px;
      font-weight: 600;
      letter-spacing: 0.4px;
      white-space: nowrap;
    }
    :host(.with-icon) {
      padding-left: 6px;
    }
    :host(.count) {
      padding: 2px 8px;
    }
    :host(.small) {
      padding: 3px 8px;
      font-size: 11px;
      line-height: 14px;
    }
  `,
  host: {
    '[class.with-icon]': '!!icon()',
    '[class.count]': 'variant() === "count"',
    '[class.small]': 'size() === "s"',
    '[style.--_bg]': 'colors().bg',
    '[style.--_fg]': 'colors().fg',
    '[style.--_radius.px]': 'radius() ?? (variant() === "count" ? 10 : 8)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Badge {
  /** `tag` (default) or `count`. */
  readonly variant = input<'tag' | 'count'>('tag');
  /** Colour tone. Default `neutral` for tags (#ECE6F0 / #49454F), `secondary` for counts. */
  readonly tone = input<BadgeTone | undefined>(undefined);
  /** Strong background + white text. */
  readonly filled = input(false, { transform: booleanAttribute });
  /** `m` (default) or `s`. */
  readonly size = input<'m' | 's'>('m');
  /** Leading Material Symbol. */
  readonly icon = input<string | undefined>(undefined);
  /** Leading icon size in px. Default 16. */
  readonly iconSize = input(16);
  /** Filled icon glyph. */
  readonly iconFilled = input(false, { transform: booleanAttribute });
  /** Corner radius override in px (mockups also use 10 and 12). */
  readonly radius = input<number | undefined>(undefined);

  protected readonly colors = computed(() => {
    const tone = this.tone() ?? (this.variant() === 'count' ? 'secondary' : 'neutral');
    if (tone === 'glass') {
      return { bg: soften('var(--mu-surface-container-lowest)', 60), fg: 'inherit', icon: 'currentColor' };
    }
    const t = MU_TONES[tone];
    if (this.filled()) {
      const bg = tone === 'neutral' ? 'var(--mu-secondary)' : t.strong;
      return { bg, fg: t.onStrong, icon: t.onStrong };
    }
    return { bg: t.container, fg: t.onContainer, icon: tone === 'neutral' || tone === 'secondary' ? t.onContainer : t.strong };
  });
}
