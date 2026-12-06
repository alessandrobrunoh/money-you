import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { formatEuro, formatPercent } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Select } from '../../../../shared/ui/select/select';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { MarketTile } from '../../components/market-tile/market-tile';
import { MarketsApi } from '../../data/markets-api';
import {
  ASSET_PERIOD_OPTIONS,
  ASSET_PERIOD_TITLE,
  AssetPeriod,
  assetShape,
  instrumentIcon,
  tickerLabel,
} from '../../data/markets.models';

const AS_OF = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** 2.5 Mercati — portfolio effect, index tiles and the user's assets with prices. */
@Component({
  selector: 'mu-markets-page',
  imports: [RouterLink, TopAppBar, IconButton, Page, Card, Amount, MarketTile, SectionHeader, Select, List, ListItem, ListIcon],
  providers: [MarketsApi],
  templateUrl: './markets-page.html',
  styleUrl: './markets-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarketsPage {
  private readonly markets = inject(MarketsApi);
  private readonly portfolio = inject(PortfolioStore);

  protected readonly indices = this.markets.indices;
  protected readonly periodOptions = ASSET_PERIOD_OPTIONS;
  protected readonly period = signal<AssetPeriod>('oggi');

  protected readonly effect = computed(() => {
    const p = this.period();
    const e = this.markets.effect(p);
    return { ...e, title: `Effetto sul tuo portafoglio ${ASSET_PERIOD_TITLE[p]}`, pctText: formatPercent(e.pct, { decimals: 2, signed: true }) };
  });

  /** Freshness of the quotes used for the valuation (oldest one). */
  protected readonly status = computed(() => {
    const asOf = this.portfolio.summary()?.pricesAsOf;
    return asOf ? `Prezzi aggiornati al ${AS_OF.format(new Date(asOf))}` : 'Prezzi non disponibili';
  });

  protected readonly assets = computed(() => {
    const p = this.period();
    return this.markets.held().map((a, i) => {
      const change = this.markets.change(a, p);
      return {
        symbol: a.ticker.toLowerCase(),
        name: a.name,
        ticker: tickerLabel(a.ticker, a.kind),
        icon: instrumentIcon(a.kind, a.ticker),
        shape: assetShape(i),
        tone: a.kind === 'crypto' ? ('warning' as const) : ('primary' as const),
        price: formatEuro(a.price, { decimals: a.price >= 1000 ? 0 : 2, symbol: 'suffix' }),
        change: formatPercent(change, { decimals: 2, signed: true }),
        changeTone: change < 0 ? ('error' as const) : ('success' as const),
      };
    });
  });
}
