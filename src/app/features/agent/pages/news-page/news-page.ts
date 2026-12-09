import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { CategoriesStore, CategoryDto } from '../../../../core/data/categories-store';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { Card } from '../../../../shared/ui/card/card';
import { ChipSet } from '../../../../shared/ui/chip/chip-set';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBNewsCard } from '../../components/agent-b-news-card/agent-b-news-card';
import { AgentReportsApi } from '../../data/agent-reports-api';
import type { CategoryRoleDto } from '../../data/agent-reports.dto';
import { InstrumentInfo, NEWS_FILTERS, NewsFilter, toNewsItem } from '../../data/agent-reports.models';

/**
 * 7.9 Notizie filtrate: how many articles the agent kept for you, impact filters and the articles.
 * The API returns only the kept articles (`GET /agent/news`), so the page doesn't claim how many were read.
 */
@Component({
  selector: 'mu-news-page',
  imports: [TopAppBar, Page, Card, ChipSet, AgentBNewsCard],
  templateUrl: './news-page.html',
  styleUrl: './news-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewsPage {
  private readonly api = inject(AgentReportsApi);
  private readonly portfolio = inject(PortfolioStore);
  private readonly categories = inject(CategoriesStore);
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

  /** Category key → role of the active account (`role` is sent by the API on every category). */
  private readonly roles = computed(() => {
    const map = new Map<string, CategoryRoleDto>();
    for (const c of this.categories.categories() as (CategoryDto & { role?: CategoryRoleDto })[]) {
      if (c.role) map.set(c.key, c.role);
    }
    return map;
  });

  private readonly info = computed(() => {
    const map = new Map<string, InstrumentInfo>();
    const roles = this.roles();
    for (const i of this.catalogRes.hasValue() ? (this.catalogRes.value() ?? []) : []) {
      const key = i.defaultCategory ?? undefined;
      map.set(i.id, { kind: i.kind, categoryKey: key, categoryRole: key ? roles.get(key) : undefined });
    }
    const held = new Set<string>();
    for (const h of this.portfolio.holdings()) {
      if (!h.instrument) continue;
      const category = h.category as (typeof h.category & { role?: CategoryRoleDto }) | null;
      map.set(h.instrument.id, {
        label: h.name,
        categoryKey: category?.key,
        categoryRole: category?.role ?? (category ? roles.get(category.key) : undefined),
        kind: h.instrument.kind,
        // Held on two platforms: no single position to open, the chip falls back to the category.
        positionId: held.has(h.instrument.id) ? undefined : h.id,
      });
      held.add(h.instrument.id);
    }
    return map;
  });

  protected readonly items = computed(() => {
    const info = this.info();
    const now = Date.now();
    return this.articles().map((a) => toNewsItem(a, (id) => info.get(id) ?? {}, now));
  });

  /** Counts the API really has: the articles kept for you and how many of them are high impact (A7). */
  protected readonly summary = computed(() => {
    const items = this.items();
    const high = items.filter((n) => n.impact === 'high').length;
    const kept = items.length === 1 ? '1 notizia sui tuoi strumenti' : `${items.length} notizie sui tuoi strumenti`;
    const highText = high === 0 ? 'nessuna ad alto impatto' : high === 1 ? '1 ad alto impatto' : `${high} ad alto impatto`;
    return { kept, high: highText };
  });
  protected readonly filters = NEWS_FILTERS;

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
