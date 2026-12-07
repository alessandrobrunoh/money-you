import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { MU_TEXT_TONES, MU_TONES, MuTextTone, MuTone } from '../tone/tone';

export type StatTileTone = 'surface' | 'low' | 'lowest' | 'high' | Exclude<MuTone, 'neutral' | 'inverse'>;

/**
 * KPI tile ("Metric" in the mockups): optional icon, 12px semibold label, big value, optional
 * 12px supporting text. 16px padding, 24px radius, 4px gap. Use inside `mu-stat-grid`.
 *
 * - `size="l"` (default): value 24px semibold (2.2 Valore/Target, 7.1 Sveglie oggi)
 * - `size="m"`: value 22px medium (6.1 Accantonati / Al mese / In linea)
 * - `tone` colours the tile (6.1: `primary`, `surface`, `success`); label/value then use the
 *   tone's on-container colour. `valueTone` colours only the value (`success` → "+2,9%").
 *   Tone rule (docs/layout.md "Tones"): `success` / `error` only for a real good / bad state; an estimate or a
 *   plain change ("Ogni mese € 1.000, era € 900") is neutral: `surface` or, to stand out, `high`. Colour a signed
 *   value with `signTone()` / `| signTone` (zero stays neutral).
 * - Project extra content (mini chart, progress) in the default slot, it goes under the text.
 *
 * @example
 * <mu-stat-grid>
 *   <mu-stat-tile label="Valore" [value]="4630 | euro" />
 *   <mu-stat-tile label="Target" value="37,6%" sub="€ 4.692" />
 *   <mu-stat-tile label="Scostamento" value="−0,5 pt" sub="−€ 62" />
 *   <mu-stat-tile label="Rendimento" value="+2,9%" valueTone="success" sub="lordo / anno" />
 * </mu-stat-grid>
 * <mu-stat-tile icon="alarm" label="Sveglie oggi" value="4" />
 * <mu-stat-tile tone="success" size="m" label="In linea" value="3 su 4" />
 */
@Component({
  selector: 'mu-stat-tile',
  imports: [Icon],
  template: `
    @if (icon()) {
      <mu-icon class="icon" [name]="icon()!" [size]="20" />
    }
    <span class="label">{{ label() }}</span>
    <span class="value" [class.m]="size() === 'm'" [style.color]="valueColor()">{{ value() }}<ng-content select="[value]" /></span>
    @if (sub()) {
      <span class="sub" [style.color]="subColor()">{{ sub() }}</span>
    }
    <ng-content />
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      box-sizing: border-box;
      padding: 16px;
      border-radius: 24px;
      background: var(--_bg);
      color: var(--_fg);
    }
    .icon {
      color: var(--_icon);
      margin-bottom: 2px;
    }
    .label {
      font-size: 12px;
      line-height: 16px;
      font-weight: 600;
      letter-spacing: 0.4px;
      color: var(--_label);
    }
    .value {
      font-size: 24px;
      line-height: 1.2;
      font-weight: 600;
      white-space: nowrap;
    }
    .value.m {
      font-size: 22px;
      font-weight: 500;
    }
    .sub {
      font-size: 12px;
      line-height: 16px;
      letter-spacing: 0.3px;
    }
  `,
  host: {
    '[style.--_bg]': 'colors().bg',
    '[style.--_fg]': 'colors().fg',
    '[style.--_label]': 'colors().label',
    '[style.--_icon]': 'colors().icon',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatTile {
  /** Small label above the value. */
  readonly label = input('');
  /** Pre-formatted value (`"€ 4.630"`, `"37,6%"`). Or project `[value]` content. */
  readonly value = input('');
  /** Supporting text under the value. */
  readonly sub = input('');
  /** Optional icon above the label (20px, primary). */
  readonly icon = input<string | undefined>(undefined);
  /** Tile background tone. Default `surface` (#F3EDF7); `high` is the neutral tile that stands out (#ECE6F0). */
  readonly tone = input<StatTileTone>('surface');
  /** Value colour. Default follows the tile. */
  readonly valueTone = input<MuTextTone | undefined>(undefined);
  /** Supporting text colour. Default follows the label. */
  readonly subTone = input<MuTextTone | undefined>(undefined);
  /** `l` 24px semibold (default) or `m` 22px medium. */
  readonly size = input<'l' | 'm'>('l');

  protected readonly colors = computed(() => {
    const tone = this.tone();
    if (tone === 'surface' || tone === 'low' || tone === 'lowest' || tone === 'high') {
      const bg = {
        surface: 'var(--mu-surface-container)',
        low: 'var(--mu-surface-container-low)',
        lowest: 'var(--mu-surface-container-lowest)',
        high: 'var(--mu-surface-container-high)',
      }[tone];
      return { bg, fg: 'var(--mu-on-surface)', label: 'var(--mu-on-surface-variant)', icon: 'var(--mu-primary)' };
    }
    const t = MU_TONES[tone];
    return { bg: t.container, fg: t.onContainer, label: t.onContainer, icon: t.strong };
  });
  protected readonly valueColor = computed(() => {
    const t = this.valueTone();
    return t ? MU_TEXT_TONES[t] : null;
  });
  protected readonly subColor = computed(() => {
    const t = this.subTone();
    return t ? MU_TEXT_TONES[t] : 'var(--_label)';
  });
}
