/** Impact level the agent assigns to an article (7.9). */
export type NewsImpact = 'high' | 'medium' | 'low';

/** Asset class used by the 7.9 chips. */
export type NewsAsset = 'crypto' | 'etf' | 'cash';

/** Article kept for the user (7.9). */
export interface NewsItem {
  id: string;
  impact: NewsImpact;
  source: string;
  ago: string;
  title: string;
  why: string;
  assetLabel: string;
  assetIcon: string;
  asset: NewsAsset;
  /** In-app route of the asset chip. */
  assetLink: string;
  url: string;
}

export type NewsFilter = 'all' | 'high' | NewsAsset;

export const NEWS_FILTERS: readonly { value: NewsFilter; label: string }[] = [
  { value: 'all', label: 'Tutte' },
  { value: 'high', label: 'Alto impatto' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'etf', label: 'ETF' },
];

/** Badge text per impact. */
export const IMPACT_LABELS: Record<NewsImpact, string> = { high: 'ALTO', medium: 'MEDIO', low: 'BASSO' };

/** Last 24 hours funnel: read → relevant → kept. */
export const NEWS_FUNNEL = { read: 142, relevant: 18, kept: 6 } as const;

export const NEWS_ITEMS: readonly NewsItem[] = [
  {
    id: 'semis',
    impact: 'high',
    source: 'Reuters',
    ago: '3 h',
    title: "Semiconduttori: nuovi limiti all'export verso la Cina",
    why: 'Il tuo ETF SMH ha il 22% dei ricavi esposti alla Cina.',
    assetLabel: 'Semiconduttori',
    assetIcon: 'memory',
    asset: 'etf',
    assetLink: '/home/allocation/tematici',
    url: 'https://www.reuters.com/',
  },
  {
    id: 'bce',
    impact: 'medium',
    source: 'Il Sole 24 Ore',
    ago: '5 h',
    title: 'BCE: oggi alle 14:15 il taglio dei tassi',
    why: 'Probabile −0,25 punti sul tuo conto deposito.',
    assetLabel: 'Risparmio Revolut',
    assetIcon: 'account_balance',
    asset: 'cash',
    assetLink: '/home/allocation/liquidita',
    url: 'https://www.ilsole24ore.com/',
  },
  {
    id: 'btc-etf',
    impact: 'low',
    source: 'CoinDesk',
    ago: '8 h',
    title: 'Bitcoin ETF: afflussi per 6 miliardi a novembre',
    why: 'Sostiene il prezzo, nessuna azione richiesta.',
    assetLabel: 'Bitcoin',
    assetIcon: 'currency_bitcoin',
    asset: 'crypto',
    assetLink: '/markets/btc',
    url: 'https://www.coindesk.com/',
  },
];

/** Articles read but discarded. */
export const NEWS_DISCARDED = 136;
