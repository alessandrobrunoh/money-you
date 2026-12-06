import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type MediaTitleSize = 's' | 'm' | 'l';

/**
 * Horizontal "leading visual · title + subtitle · trailing" row used as the head of most cards
 * ("Head" / "Agent Card" / "Gift Link" / "Family View" layers): 3.1 platform cards, 6.1 goal cards,
 * 2.1 agent card, 8.6 gift link. No background: put it inside `mu-card`.
 *
 * Text colour is inherited (follows the card tone); the subtitle is the same colour at 80%,
 * which matches #49454F on neutral surfaces and #31111DCC on tertiary cards.
 *
 * Title sizes: `s` 14px semibold (default, agent card), `m` 16px semibold (3.1 "Kraken"),
 * `l` 22px bold (6.1 "Fondo emergenza"). Subtitle is 12px.
 *
 * Slots: `[leading]` (shape/avatar/icon), default (extra lines under the subtitle), `[trailing]`
 * (badge, button, percentage, arrow).
 *
 * @example
 * <mu-card tone="tertiary" direction="row" align="center">
 *   <mu-media title="Report del mattino pronto" subtitle="2 notizie rilevanti · prossimo giro 18:30">
 *     <mu-list-icon leading icon="stars" shape="burst" tone="tertiary" filled [size]="48" [iconSize]="24" />
 *     <button trailing mu-icon-button icon="arrow_forward" label="Apri report"></button>
 *   </mu-media>
 * </mu-card>
 *
 * <mu-media title="Kraken" subtitle="Chiave API · sola lettura" titleSize="m">
 *   <mu-avatar leading initials="K" shape="cookie" tone="primary" filled [size]="52" />
 *   <mu-badge trailing tone="success" icon="sync">4 min fa</mu-badge>
 * </mu-media>
 */
@Component({
  selector: 'mu-media',
  template: `
    <ng-content select="[leading]" />
    <div class="text">
      @if (title()) {
        <span class="title" [class]="'size-' + titleSize()">{{ title() }}</span>
      }
      @if (subtitle()) {
        <span class="subtitle">{{ subtitle() }}</span>
      }
      <ng-content />
    </div>
    <ng-content select="[trailing]" />
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: var(--_gap);
      width: 100%;
      min-width: 0;
    }
    .text {
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .title {
      font-size: 14px;
      line-height: 1.2;
      font-weight: 600;
      letter-spacing: 0.1px;
    }
    .title.size-m {
      font-size: 16px;
    }
    .title.size-l {
      font-size: 22px;
      line-height: 1.25;
      font-weight: 700;
      letter-spacing: 0;
    }
    .subtitle {
      font-size: 12px;
      line-height: 16px;
      letter-spacing: 0.3px;
      opacity: 0.8;
    }
  `,
  host: {
    '[style.--_gap.px]': 'gap()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Media {
  /** Title text. */
  readonly title = input('');
  /** Subtitle text (12px, 80% of the text colour). */
  readonly subtitle = input('');
  /** Title size. Default `s` (14px semibold). */
  readonly titleSize = input<MediaTitleSize>('s');
  /** Gap between leading / text / trailing in px. Default 14. */
  readonly gap = input(14);
}
