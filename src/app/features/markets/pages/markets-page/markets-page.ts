import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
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
import {
  ASSET_PERIOD_OPTIONS,
  ASSET_PERIOD_TITLE,
  AssetPeriod,
  MARKET_ASSETS,
  MARKET_INDICES,
  PORTFOLIO_EFFECT,
} from '../../data/markets.mock';

/** 2.5 Mercati — portfolio effect, index tiles and the user's assets with prices. */
@Component({
  selector: 'mu-markets-page',
  imports: [RouterLink, TopAppBar, IconButton, Page, Card, Amount, MarketTile, SectionHeader, Select, List, ListItem, ListIcon],
  templateUrl: './markets-page.html',
  styleUrl: './markets-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarketsPage {
  protected readonly indices = MARKET_INDICES;
  protected readonly periodOptions = ASSET_PERIOD_OPTIONS;
  protected readonly period = signal<AssetPeriod>('oggi');

  protected readonly effect = computed(() => {
    const p = this.period();
    const e = PORTFOLIO_EFFECT[p];
    return { ...e, title: `Effetto sul tuo portafoglio ${ASSET_PERIOD_TITLE[p]}`, pctText: formatPercent(e.pct, { decimals: 2, signed: true }) };
  });

  protected readonly assets = computed(() => {
    const p = this.period();
    return MARKET_ASSETS.map((a) => {
      const change = a.change[p];
      return {
        symbol: a.symbol,
        name: a.name,
        ticker: a.ticker,
        icon: a.icon,
        shape: a.shape,
        tone: a.kind === 'crypto' ? ('warning' as const) : ('primary' as const),
        price: formatEuro(a.price, { decimals: a.listDecimals, symbol: 'suffix' }),
        change: formatPercent(change, { decimals: 2, signed: true }),
        changeTone: change < 0 ? ('error' as const) : ('success' as const),
      };
    });
  });
}
