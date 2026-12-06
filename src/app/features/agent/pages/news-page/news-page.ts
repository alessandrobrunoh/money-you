import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { Card } from '../../../../shared/ui/card/card';
import { ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBNewsCard } from '../../components/agent-b-news-card/agent-b-news-card';
import { NEWS_DISCARDED, NEWS_FILTERS, NEWS_FUNNEL, NEWS_ITEMS, NewsFilter } from '../../data/agent-b-news.mock';

/** 7.9 Notizie filtrate: what the agent read, impact filters and the articles kept for you. */
@Component({
  selector: 'mu-news-page',
  imports: [TopAppBar, IconButton, Page, Card, ChipSet, AgentBNewsCard],
  templateUrl: './news-page.html',
  styleUrl: './news-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewsPage {
  protected readonly funnel = NEWS_FUNNEL;
  protected readonly discarded = NEWS_DISCARDED;
  protected readonly filters = NEWS_FILTERS;

  /** Mini funnel bars: read → relevant → kept (heights from the mockup). */
  protected readonly steps = [
    { value: NEWS_FUNNEL.read, height: 64, color: 'var(--mu-outline-variant)', label: 'letti' },
    { value: NEWS_FUNNEL.relevant, height: 40, color: 'var(--mu-primary-light)', label: 'sui tuoi asset' },
    { value: NEWS_FUNNEL.kept, height: 24, color: 'var(--mu-primary)', label: 'tenuti' },
  ];

  protected readonly filter = signal<NewsFilter>('all');
  protected readonly news = computed(() => {
    const f = this.filter();
    if (f === 'all') return NEWS_ITEMS;
    if (f === 'high') return NEWS_ITEMS.filter((n) => n.impact === 'high');
    return NEWS_ITEMS.filter((n) => n.asset === f);
  });
}
