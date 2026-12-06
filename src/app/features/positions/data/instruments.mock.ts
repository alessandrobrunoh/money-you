import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** Instrument catalogue searched in 3.5 and recorded in 3.6. */

export type InstrumentType = 'etf' | 'etp' | 'stock' | 'crypto' | 'bond' | 'other';

export interface Instrument {
  id: string;
  name: string;
  isin: string;
  ticker: string;
  type: InstrumentType;
  /** ETF distribution policy. */
  policy?: 'acc' | 'dist';
  ucits?: boolean;
  /** Total expense ratio, percent. */
  ter?: number;
  /** Last price in EUR. */
  price: number;
  currency: string;
  /** Extra search terms (index, theme, synonyms). */
  keywords: string;
  /** Initials on the 3.6 instrument card. */
  initials: string;
  /** Text of the AI note in 3.6. */
  aiNote: string;
}

export const INSTRUMENT_TYPES: readonly { value: InstrumentType | 'all'; label: string; section: string; icon: string }[] = [
  { value: 'all', label: 'Tutti', section: 'Risultati', icon: 'search' },
  { value: 'etf', label: 'ETF', section: 'ETF', icon: 'public' },
  { value: 'etp', label: 'ETC/ETP', section: 'ETC/ETP', icon: 'diamond' },
  { value: 'stock', label: 'Azioni', section: 'Azioni', icon: 'show_chart' },
  { value: 'crypto', label: 'Crypto', section: 'Crypto', icon: 'currency_bitcoin' },
  { value: 'bond', label: 'Obbligazioni', section: 'Obbligazioni', icon: 'account_balance' },
  { value: 'other', label: 'Altro', section: 'Altro', icon: 'category' },
];

/** Shapes cycled on the result rows (as in the mockup list). */
export const RESULT_SHAPES: readonly ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf'];

/** TER threshold of the "TER < 0,25%" chip. */
export const LOW_TER = 0.25;

export const INSTRUMENTS: readonly Instrument[] = [
  // ETF (3.5 results, mockup order)
  { id: 'swda', name: 'iShares Core MSCI World', isin: 'IE00B4L5Y983', ticker: 'SWDA', type: 'etf', policy: 'acc', ucits: true, ter: 0.2, price: 104.62, currency: 'EUR', keywords: 'msci world globale azionario', initials: 'iS', aiNote: 'Riconosciuto automaticamente: azionario globale, 1.430 titoli, TER 0,20%, domicilio Irlanda.' },
  { id: 'xdwd', name: 'Xtrackers MSCI World', isin: 'IE00BJ0KDQ92', ticker: 'XDWD', type: 'etf', policy: 'acc', ucits: true, ter: 0.19, price: 112.4, currency: 'EUR', keywords: 'msci world globale azionario', initials: 'Xt', aiNote: 'Riconosciuto automaticamente: azionario globale, 1.400 titoli, TER 0,19%, domicilio Irlanda.' },
  { id: 'vwce', name: 'Vanguard FTSE All-World', isin: 'IE00BK5BQT80', ticker: 'VWCE', type: 'etf', policy: 'acc', ucits: true, ter: 0.22, price: 131.08, currency: 'EUR', keywords: 'msci world all-world globale emergenti azionario', initials: 'V', aiNote: 'Riconosciuto automaticamente: azionario globale con emergenti, 3.700 titoli, TER 0,22%, domicilio Irlanda.' },
  { id: 'cw8', name: 'Amundi MSCI World', isin: 'LU1681043599', ticker: 'CW8', type: 'etf', policy: 'acc', ucits: true, ter: 0.38, price: 538.9, currency: 'EUR', keywords: 'msci world globale azionario', initials: 'A', aiNote: 'Riconosciuto automaticamente: azionario globale sintetico, TER 0,38%, domicilio Lussemburgo.' },
  { id: 'spyi', name: 'SPDR MSCI ACWI IMI', isin: 'IE00B3YLTY66', ticker: 'SPYI', type: 'etf', policy: 'acc', ucits: true, ter: 0.17, price: 228.15, currency: 'EUR', keywords: 'msci world acwi imi globale small cap azionario', initials: 'SP', aiNote: 'Riconosciuto automaticamente: azionario globale incluse small cap, TER 0,17%, domicilio Irlanda.' },
  // more ETF
  { id: 'iwrd', name: 'iShares MSCI World Dist', isin: 'IE00B0M62Q58', ticker: 'IWRD', type: 'etf', policy: 'dist', ucits: true, ter: 0.5, price: 78.9, currency: 'EUR', keywords: 'msci world globale dividendi azionario', initials: 'iS', aiNote: 'Riconosciuto automaticamente: azionario globale a distribuzione, TER 0,50%, domicilio Irlanda.' },
  { id: 'vwrl', name: 'Vanguard FTSE All-World Dist', isin: 'IE00B3RBWM25', ticker: 'VWRL', type: 'etf', policy: 'dist', ucits: true, ter: 0.22, price: 121.4, currency: 'EUR', keywords: 'msci world all-world globale dividendi azionario', initials: 'V', aiNote: 'Riconosciuto automaticamente: azionario globale a distribuzione, TER 0,22%, domicilio Irlanda.' },
  { id: 'sxr8', name: 'iShares Core S&P 500', isin: 'IE00B5BMR087', ticker: 'SXR8', type: 'etf', policy: 'acc', ucits: true, ter: 0.07, price: 560.1, currency: 'EUR', keywords: 'sp500 s&p usa america azionario', initials: 'iS', aiNote: 'Riconosciuto automaticamente: azionario USA, 500 titoli, TER 0,07%, domicilio Irlanda.' },
  // ETC / ETP
  { id: 'igln', name: 'iShares Physical Gold', isin: 'IE00B4ND3602', ticker: 'IGLN', type: 'etp', ter: 0.12, price: 58.2, currency: 'EUR', keywords: 'oro gold etc materie prime', initials: 'Au', aiNote: 'Riconosciuto automaticamente: ETC su oro fisico, TER 0,12%, domicilio Irlanda.' },
  { id: 'phag', name: 'WisdomTree Physical Silver', isin: 'JE00B1VS3333', ticker: 'PHAG', type: 'etp', ter: 0.49, price: 28.1, currency: 'EUR', keywords: 'argento silver etc materie prime', initials: 'Ag', aiNote: 'Riconosciuto automaticamente: ETC su argento fisico, TER 0,49%, domicilio Jersey.' },
  { id: 'abtc', name: '21Shares Bitcoin ETP', isin: 'CH0454664001', ticker: 'ABTC', type: 'etp', ter: 1.49, price: 31.5, currency: 'EUR', keywords: 'bitcoin btc crypto etp', initials: '21', aiNote: 'Riconosciuto automaticamente: ETP su Bitcoin con sottostante fisico, TER 1,49%.' },
  // Azioni
  { id: 'nvda', name: 'NVIDIA', isin: 'US67066G1040', ticker: 'NVDA', type: 'stock', price: 165.2, currency: 'USD', keywords: 'semiconduttori chip ai usa', initials: 'N', aiNote: 'Riconosciuto automaticamente: azione USA, settore semiconduttori, quotata al Nasdaq.' },
  { id: 'aapl', name: 'Apple', isin: 'US0378331005', ticker: 'AAPL', type: 'stock', price: 215.3, currency: 'USD', keywords: 'tecnologia usa iphone', initials: 'A', aiNote: 'Riconosciuto automaticamente: azione USA, settore tecnologia, quotata al Nasdaq.' },
  { id: 'enel', name: 'Enel', isin: 'IT0003128367', ticker: 'ENEL', type: 'stock', price: 7.42, currency: 'EUR', keywords: 'energia utility italia', initials: 'E', aiNote: 'Riconosciuto automaticamente: azione italiana, settore utility, Tobin tax 0,1%.' },
  // Crypto
  { id: 'btc', name: 'Bitcoin', isin: '—', ticker: 'BTC', type: 'crypto', price: 10850, currency: 'EUR', keywords: 'bitcoin btc layer 1', initials: '₿', aiNote: 'Riconosciuto automaticamente: criptovaluta Layer 1, custodia sul tuo exchange o wallet.' },
  { id: 'eth', name: 'Ethereum', isin: '—', ticker: 'ETH', type: 'crypto', price: 3567, currency: 'EUR', keywords: 'ethereum eth layer 1 defi', initials: 'Ξ', aiNote: 'Riconosciuto automaticamente: criptovaluta Layer 1 con smart contract.' },
  { id: 'sol', name: 'Solana', isin: '—', ticker: 'SOL', type: 'crypto', price: 138, currency: 'EUR', keywords: 'solana sol layer 1 staking', initials: 'S', aiNote: 'Riconosciuto automaticamente: criptovaluta Layer 1, staking disponibile.' },
  // Obbligazioni
  { id: 'btp-valore-27', name: 'BTP Valore 2027', isin: 'IT0005547408', ticker: 'BTPV27', type: 'bond', price: 101.2, currency: 'EUR', keywords: 'btp valore titoli di stato italia', initials: 'BTP', aiNote: 'Riconosciuto automaticamente: titolo di Stato italiano, tassazione agevolata 12,5%.' },
];

export function findInstrument(id: string | null | undefined): Instrument | undefined {
  return INSTRUMENTS.find((i) => i.id === id);
}

/** "IE00B4L5Y983 · SWDA · Acc" */
export function instrumentCaption(i: Instrument): string {
  const tail = i.policy ? (i.policy === 'acc' ? 'Acc' : 'Dist') : i.currency;
  return i.isin === '—' ? `${i.ticker} · ${tail}` : `${i.isin} · ${i.ticker} · ${tail}`;
}
