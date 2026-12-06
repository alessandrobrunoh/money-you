import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from '../icon/icon';
import { MU_TONES, MuTone, soften } from '../tone/tone';

export type CalloutTone = MuTone | 'lowest' | 'glass';

/**
 * Inline notice ("Banner" in the mockups): leading icon, text, optional title and an optional
 * right-aligned action row.
 *
 * Variants:
 * - `size="m"` (default): 16px padding, 24px radius, 24px icon, 14/20 text — agent suggestions
 *   (`tone="primary"`, icon `stars`), info (`secondary`, icon `info`/`lock`/`encrypted`),
 *   warnings (`warning`, icon `warning`), errors (`error`, icon `error`), good news (`success`).
 * - `size="s"`: compact note inside cards — 10px 12px padding, 16px radius, 18px icon, 12px text
 *   (1.3 "Vede i saldi…" with `tone="lowest"`, 3.6 AI note with `tone="glass"`).
 * - `variant="plain"`: no background, 18px icon + 12px text in the tone's strong colour
 *   (3.1 "Verificato: la chiave non può muovere soldi").
 *
 * Slots: default = text; `[actions]` = buttons (row, right-aligned, 8px gap); `[trailing]` =
 * element at the end of the first row.
 *
 * @example
 * <mu-callout icon="stars">
 *   Crypto sopra il target: l'agente propone una pausa sugli acquisti.
 *   <ng-container actions>
 *     <button mu-button="text">Ignora</button>
 *     <button mu-button>Applica pausa</button>
 *   </ng-container>
 * </mu-callout>
 * <mu-callout tone="warning" icon="warning" title="Orizzonte breve: niente asset volatili">…</mu-callout>
 * <mu-callout tone="lowest" size="s" icon="lock">Vede i saldi. Non può fare ordini né prelievi.</mu-callout>
 * <mu-callout tone="success" variant="plain" icon="verified_user">Verificato: la chiave non può muovere soldi</mu-callout>
 */
@Component({
  selector: 'mu-callout',
  imports: [Icon],
  template: `
    <div class="row">
      @if (icon()) {
        <mu-icon class="icon" [name]="icon()!" [size]="iconPx()" [color]="colors().icon" />
      }
      <div class="body">
        @if (title()) {
          <p class="title">{{ title() }}</p>
        }
        <div class="text"><ng-content /></div>
      </div>
      <ng-content select="[trailing]" />
    </div>
    <div class="actions"><ng-content select="[actions]" /></div>
  `,
  styleUrl: './callout.scss',
  host: {
    role: 'note',
    '[class]': '"size-" + size() + " variant-" + variant()',
    '[style.--_bg]': 'colors().bg',
    '[style.--_fg]': 'colors().fg',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Callout {
  /** Colour tone. Default `primary` (#EADDFF / #21005D). */
  readonly tone = input<CalloutTone>('primary');
  /** Leading Material Symbol (mockups: stars, info, warning, error, lock, shield, encrypted…). */
  readonly icon = input<string | undefined>(undefined);
  /** Optional bold first line. */
  readonly title = input<string | undefined>(undefined);
  /** `m` (default) or `s` (compact note). */
  readonly size = input<'m' | 's'>('m');
  /** `filled` (default) or `plain` (no background). */
  readonly variant = input<'filled' | 'plain'>('filled');

  protected readonly iconPx = computed(() => (this.size() === 's' || this.variant() === 'plain' ? 18 : 24));

  protected readonly colors = computed(() => {
    const tone = this.tone();
    if (tone === 'lowest') {
      return { bg: 'var(--mu-surface-container-lowest)', fg: 'var(--mu-on-surface-variant)', icon: 'var(--mu-on-surface-variant)' };
    }
    if (tone === 'glass') {
      return { bg: soften('var(--mu-surface-container-lowest)', 60), fg: 'inherit', icon: 'var(--mu-primary)' };
    }
    const t = MU_TONES[tone];
    if (this.variant() === 'plain') return { bg: 'transparent', fg: t.strong, icon: t.strong };
    return { bg: t.container, fg: t.onContainer, icon: t.onContainer };
  });
}
