import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { MU_TEXT_TONES, MU_TONES, MuTextTone, soften } from '../tone/tone';

export type ListItemTone = 'default' | 'lowest' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error';
export type ListItemHeadline = 'default' | 'strong' | 'dense';

/**
 * Row of a segmented `mu-list`. Use the element form for static rows, or put the attribute on a
 * native `<a>` (with `routerLink`) / `<button>` (with `(click)`) for interactive rows: they get the
 * M3 state layer, focus ring and an expressive corner morph on press.
 *
 * Layout: `[leading]` slot · text column (headline, supporting, default slot below them) ·
 * trailing value column (`value` / `valueSub`) · `[trailing]` slot · optional chevron.
 *
 * Headline styles: `default` 16px regular, `strong` 14px semibold (8.2 accounts), `dense` 14px
 * regular (3.1 permission rows). `dense` items also use 10px vertical padding.
 *
 * Tones: `lowest` white (inside cards), `primary` = selected (#EADDFF), `success`/`warning`/`error`/
 * `tertiary` = soft 60% container (2.2 "Rendimento netto").
 *
 * @example
 * <mu-list-item headline="Conto deposito Illimity" supporting="vincolato 12 mesi · 3,25%"
 *               [value]="3000 | euro" valueSub="64,8%">
 *   <mu-list-icon leading icon="lock" shape="cookie" color="var(--mu-primary)" />
 *   <mu-progress-bar [value]="65" />   <!-- default slot: under the supporting text -->
 * </mu-list-item>
 *
 * <a mu-list-item routerLink="/home/allocazione/etf" headline="ETF core" supporting="41,2% · € 5.142" chevron>
 *   <mu-list-icon leading shape="bar" color="var(--mu-cat-etf)" />
 *   <mu-badge trailing tone="error">−2,4 pt</mu-badge>
 * </a>
 *
 * <mu-list-item headline="Rendimento netto" supporting="dopo costi e tasse" tone="success"
 *               value="€ 65,78" valueSub="+1,42%" valueTone="success" valueSubTone="success" />
 */
@Component({
  selector: 'mu-list-item, a[mu-list-item], button[mu-list-item]',
  imports: [Icon],
  templateUrl: './list-item.html',
  styleUrl: './list-item.scss',
  host: {
    class: 'mu-list-item',
    '[class.dense]': 'headlineStyle() === "dense"',
    '[class.top]': 'align() === "top"',
    '[style.--mu-li-bg]': 'background()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListItem {
  /** Primary text. */
  readonly headline = input('');
  /** Secondary text under the headline. */
  readonly supporting = input('');
  /** Colour of the supporting text. Default `variant` (#49454F). */
  readonly supportingTone = input<MuTextTone>('variant');
  /** Headline typography. Default `default` (16px regular). */
  readonly headlineStyle = input<ListItemHeadline>('default');
  /** Trailing value (pre-formatted, e.g. `"€ 537,08"`), 16px semibold. */
  readonly value = input('');
  /** Small line under the value, 12px (e.g. `"64,8%"`, `"punti"`, `"Fatto"`). */
  readonly valueSub = input('');
  /** Colour of `value`. Default `default`. */
  readonly valueTone = input<MuTextTone>('default');
  /** Colour of `valueSub`. Default `variant`. */
  readonly valueSubTone = input<MuTextTone>('variant');
  /** Value size: `m` 16px (default) or `s` 14px (times like "07:00"). */
  readonly valueSize = input<'m' | 's'>('m');
  /** Show a trailing chevron (navigation rows). */
  readonly chevron = input(false, { transform: booleanAttribute });
  /** Background tone. Default inherits the list surface. */
  readonly tone = input<ListItemTone>('default');
  /** Vertical alignment of the row content. Default `center`. */
  readonly align = input<'center' | 'top'>('center');

  protected readonly textTones = MU_TEXT_TONES;

  protected readonly background = computed(() => {
    const t = this.tone();
    switch (t) {
      case 'default':
        return null;
      case 'lowest':
        return 'var(--mu-surface-container-lowest)';
      case 'primary':
      case 'secondary':
        return MU_TONES[t].container;
      default:
        return soften(MU_TONES[t].container, 60);
    }
  });
}
