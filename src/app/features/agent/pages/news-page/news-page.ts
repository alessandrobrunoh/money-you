import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { Card } from '../../../../shared/ui/card/card';
import { ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBNewsCard } from '../../components/agent-b-news-card/agent-b-news-card';
import { AgentReportsApi } from '../../data/agent-reports-api';
import { InstrumentInfo, NEWS_FILTERS, NewsFilter, toNewsItem } from '../../data/agent-reports.models';

/**
 * Local fallback: the API returns only the articles kept for the caller (`GET /agent/news`); there is no endpoint
 * for how many articles the agent read and matched to the household's assets, so those two counts are constants.
 */
const FUNNEL_FALLBACK = { read: 142, relevant: 18 } as const;

/** 7.9 Notizie filtrate: what the agent read, impact filters and the articles kept for you. */
@Component({
  selector: 'mu-news-page',
  imports: [TopAppBar, IconButton, Page, Card, ChipSet, AgentBNewsCard],
  templateUrl: './news-page.html',
  styleUrl: './news-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewsPage {
  private readonly api = inject(AgentReportsApi);
  private readonly portfolio = inject(PortfolioStore);
  private readonly newsRes = this.api.newsResource();
  private readonly articles = computed(() => (this.newsRes.hasValue() ? this.newsRes.value() : []));

  /** Instruments of the articles that are not held in the active account: their kind comes from the catalog. */
  private readonly missing = computed(() => {
    const held = new Set(this.portfolio.holdings().map((h) => h.instrument?.id));
    return this.articles()
      .map((a) => a.impacts[0]?.instrumentId)
      .filter((id): id is string => !!id && !held.has(id));
  });
  private readonly catalogRes = this.api.instrumentsResource(this.missing);

  private readonly info = computed(() => {
    const map = new Map<string, InstrumentInfo>();
    for (const i of this.catalogRes.hasValue() ? (this.catalogRes.value() ?? []) : []) {
      map.set(i.id, { kind: i.kind, categoryKey: i.defaultCategory ?? undefined });
    }
    for (const h of this.portfolio.holdings()) {
      if (h.instrument) map.set(h.instrument.id, { label: h.name, categoryKey: h.category?.key, kind: h.instrument.kind });
    }
    return map;
  });

  protected readonly items = computed(() => {
    const info = this.info();
    const now = Date.now();
    return this.articles().map((a) => toNewsItem(a, (id) => info.get(id) ?? {}, now));
  });

  protected readonly funnel = computed(() => {
    const kept = this.items().length;
    const relevant = Math.max(FUNNEL_FALLBACK.relevant, kept);
    return { read: Math.max(FUNNEL_FALLBACK.read, relevant), relevant, kept };
  });
  protected readonly discarded = computed(() => this.funnel().read - this.funnel().kept);
  protected readonly filters = NEWS_FILTERS;

  /** Mini funnel bars: read → relevant → kept (heights from the mockup). */
  protected readonly steps = computed(() => {
    const f = this.funnel();
    return [
      { value: f.read, height: 64, color: 'var(--mu-outline-variant)', label: 'letti' },
      { value: f.relevant, height: 40, color: 'var(--mu-primary-light)', label: 'sui tuoi asset' },
      { value: f.kept, height: 24, color: 'var(--mu-primary)', label: 'tenuti' },
    ];
  });

  protected readonly loading = computed(() => this.newsRes.isLoading());
  protected readonly error = computed(() => {
    const e = this.newsRes.error();
    return e ? errorMessage(e) : null;
  });

  protected readonly filter = signal<NewsFilter>('all');
  protected readonly news = computed(() => {
    const f = this.filter();
    const all = this.items();
    if (f === 'all') return all;
    if (f === 'high') return all.filter((n) => n.impact === 'high');
    return all.filter((n) => n.asset === f);
  });
}
