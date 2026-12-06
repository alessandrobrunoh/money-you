import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Chip } from '../../../../shared/ui/chip/chip';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { IMPACT_LABELS, NewsItem } from '../../data/agent-reports.models';

/**
 * 7.9 news card. High impact articles get the error-container card (36px corners), the others the
 * surface container (28px). Meta row with impact badge, source and a bookmark toggle; title; the
 * agent's "why it matters" line; asset chip and "Leggi".
 */
@Component({
  selector: 'mu-agent-b-news-card',
  imports: [RouterLink, Card, Badge, Icon, IconButton, Chip, Button],
  template: `
    <mu-card [tone]="high() ? 'error' : 'surface'" [radius]="high() ? 36 : 28" [gap]="10">
      <div class="meta">
        <mu-badge [tone]="badge().tone" [filled]="high()" icon="bolt" [iconSize]="14" [radius]="10">
          {{ labels[item().impact] }}
        </mu-badge>
        <span class="source">{{ item().source }} · {{ item().ago }}</span>
        <button
          mu-icon-button="tonal"
          icon="bookmark"
          toggle
          [size]="32"
          [iconSize]="18"
          [(selected)]="saved"
          [label]="saved() ? 'Rimuovi dai salvati' : 'Salva'"
        ></button>
      </div>
      <h3 class="title">{{ item().title }}</h3>
      <p class="why">
        <mu-icon name="stars" [size]="16" />
        <span>{{ item().why }}</span>
      </p>
      <div class="asset">
        <a mu-chip [tone]="high() ? 'surface' : 'container'" [icon]="item().assetIcon" [routerLink]="item().assetLink">
          {{ item().assetLabel }}
        </a>
        <a mu-button="tonal" icon="open_in_new" [href]="item().url" target="_blank" rel="noopener">Leggi</a>
      </div>
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
    .meta {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .source {
      flex: 1 1 0;
      font-size: 12px;
      line-height: normal;
      letter-spacing: 0.3px;
      color: var(--mu-on-surface-variant);
    }
    .title {
      margin: 0;
      font-size: 22px;
      line-height: normal;
      font-weight: 500;
      color: var(--mu-on-surface);
    }
    .why {
      display: flex;
      gap: 8px;
      margin: 0;
      font-size: 14px;
      line-height: normal;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface-variant);
      mu-icon {
        flex-shrink: 0;
        margin-top: 1px;
        color: var(--mu-primary);
      }
    }
    .asset {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    :host(.high) {
      .title,
      .why {
        color: var(--mu-on-error-container);
      }
      .why mu-icon {
        color: var(--mu-error);
      }
    }
  `,
  host: {
    '[class.high]': 'high()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentBNewsCard {
  /** Article to show. */
  readonly item = input.required<NewsItem>();
  /** Bookmarked (two-way bindable). */
  readonly saved = model(false);

  protected readonly labels = IMPACT_LABELS;
  protected readonly high = computed(() => this.item().impact === 'high');
  protected readonly badge = computed(() => {
    switch (this.item().impact) {
      case 'high':
        return { tone: 'error' as const };
      case 'medium':
        return { tone: 'warning' as const };
      default:
        return { tone: 'success' as const };
    }
  });
}
