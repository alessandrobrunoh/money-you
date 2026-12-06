import { formatPercent } from '../../../shared/format';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { InstrumentDto, InstrumentKindDto } from './positions.dto';

/** Instrument families shown in 3.5 / 3.6 (the catalogue's `etc` is shown as ETC/ETP, `fund`/`cash` as Altro). */
export type InstrumentType = 'etf' | 'etp' | 'stock' | 'crypto' | 'bond' | 'other';

export const INSTRUMENT_TYPES: readonly { value: InstrumentType | 'all'; label: string; section: string; icon: string }[] = [
  { value: 'all', label: 'Tutti', section: 'Risultati', icon: 'search' },
  { value: 'etf', label: 'ETF', section: 'ETF', icon: 'public' },
  { value: 'etp', label: 'ETC/ETP', section: 'ETC/ETP', icon: 'diamond' },
  { value: 'stock', label: 'Azioni', section: 'Azioni', icon: 'show_chart' },
  { value: 'crypto', label: 'Crypto', section: 'Crypto', icon: 'currency_bitcoin' },
  { value: 'bond', label: 'Obbligazioni', section: 'Obbligazioni', icon: 'account_balance' },
  { value: 'other', label: 'Altro', section: 'Altro', icon: 'category' },
];

/** Catalogue `kind` filter for a type chip (`undefined` = filter on the client). */
export const TYPE_TO_KIND: Record<InstrumentType, InstrumentKindDto | undefined> = {
  etf: 'etf',
  etp: 'etc',
  stock: 'stock',
  crypto: 'crypto',
  bond: 'bond',
  other: undefined,
};

export function instrumentType(kind: string): InstrumentType {
  switch (kind) {
    case 'etf':
    case 'stock':
    case 'crypto':
    case 'bond':
      return kind;
    case 'etc':
      return 'etp';
    default:
      return 'other';
  }
}

export const TYPE_LABELS: Record<InstrumentType, string> = {
  etf: 'ETF',
  etp: 'ETC/ETP',
  stock: 'Azione',
  crypto: 'Crypto',
  bond: 'Obbligazione',
  other: 'Altro',
};

/** Shapes cycled on the result rows (as in the mockup list). */
export const RESULT_SHAPES: readonly ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf'];

/** TER threshold of the "TER < 0,25%" chip. */
export const LOW_TER = 0.25;

/** Countries of the ISIN prefixes in the catalogue (AI note in 3.6). */
const DOMICILE: Record<string, string> = {
  IE: 'Irlanda',
  LU: 'Lussemburgo',
  JE: 'Jersey',
  DE: 'Germania',
  FR: 'Francia',
  NL: 'Paesi Bassi',
  IT: 'Italia',
  US: 'USA',
  CH: 'Svizzera',
  GB: 'Regno Unito',
};

/** EU-domiciled funds are UCITS: the catalogue has no flag, so it is read from the name or the ISIN country. */
export function isUcits(i: Pick<InstrumentDto, 'name' | 'isin' | 'kind'>): boolean {
  if (i.kind !== 'etf' && i.kind !== 'fund') return false;
  return /ucits/i.test(i.name) || ['IE', 'LU', 'DE', 'FR', 'NL'].includes(i.isin?.slice(0, 2) ?? '');
}

/** "IE00B4L5Y983 · SWDA · Acc" */
export function instrumentCaption(i: Pick<InstrumentDto, 'isin' | 'ticker' | 'distribution' | 'currency'>): string {
  const tail = i.distribution ? (i.distribution === 'acc' ? 'Acc' : 'Dist') : i.currency;
  return i.isin ? `${i.isin} · ${i.ticker} · ${tail}` : `${i.ticker} · ${tail}`;
}

/** Crypto symbols drawn in the mockups instead of a letter. */
const GLYPHS: Record<string, string> = { BTC: '₿', ETH: 'Ξ' };

/** Initials on the 3.6 instrument card: the crypto symbol or the issuer ("iShares" → "iS", "Vanguard" → "V"). */
export function instrumentInitials(i: Pick<InstrumentDto, 'name' | 'ticker' | 'kind'>): string {
  if (GLYPHS[i.ticker]) return GLYPHS[i.ticker];
  if (i.kind === 'bond') return i.ticker.slice(0, 3);
  const word = i.name.split(/\s+/)[0] ?? i.ticker;
  const upper = [...word.slice(1)].find((c) => /[A-Z]/.test(c));
  return upper ? word[0] + upper : word[0];
}

/** Glyph in the 40px circle of a 3.3 row: crypto symbol or first letter. */
export function instrumentGlyph(ticker: string | undefined, name: string): string {
  return (ticker && GLYPHS[ticker]) || name.trim().charAt(0).toUpperCase() || '?';
}

/** Text of the AI note in 3.6, built from the catalogue data. */
export function instrumentNote(i: InstrumentDto): string {
  const parts: string[] = [];
  switch (instrumentType(i.kind)) {
    case 'etf':
      parts.push(i.distribution === 'dist' ? 'ETF a distribuzione' : 'ETF ad accumulo');
      break;
    case 'etp':
      parts.push('ETC/ETP con sottostante fisico');
      break;
    case 'stock':
      parts.push(`azione ${i.isin?.startsWith('IT') ? 'italiana' : 'estera'}, quotata in ${i.currency}`);
      break;
    case 'crypto':
      parts.push('criptovaluta, custodia sul tuo exchange o wallet');
      break;
    case 'bond':
      parts.push(i.taxRegime === 'government_bond' ? 'titolo di Stato, tassazione agevolata 12,5%' : 'obbligazione');
      break;
    default:
      parts.push('strumento finanziario');
  }
  if (i.terPct !== null) parts.push(`TER ${formatPercent(i.terPct, { decimals: 2 })}`);
  const country = i.isin ? DOMICILE[i.isin.slice(0, 2)] : undefined;
  if (country && i.kind !== 'stock') parts.push(`domicilio ${country}`);
  return `Riconosciuto automaticamente: ${parts.join(', ')}.`;
}
