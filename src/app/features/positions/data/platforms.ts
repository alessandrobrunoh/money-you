import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../shared/ui/tone/tone';
import { ConnectionDto, ConnectionMethod, PlatformDto, PlatformKindDto } from './positions.dto';

/** How an institution's logo placeholder is drawn (initial on an expressive shape). */
export interface PlatformMark {
  initials: string;
  shape: ShapeName;
  tone: MuTone;
  filled?: boolean;
}

/** Catalogue section, in display order (3.2). */
export interface CatalogSection {
  id: string;
  title: string;
  kinds: readonly PlatformKindDto[];
}

export const CATALOG_SECTIONS: readonly CatalogSection[] = [
  { id: 'broker', title: 'Broker', kinds: ['broker'] },
  { id: 'crypto', title: 'Exchange e wallet', kinds: ['exchange', 'wallet'] },
  { id: 'bank', title: 'Banche e previdenza', kinds: ['bank', 'pension', 'other'] },
];

export type CatalogFilter = 'all' | 'broker' | 'bank' | 'exchange' | 'wallet';

export const CATALOG_FILTERS: readonly { value: CatalogFilter; label: string; kinds: readonly PlatformKindDto[] }[] = [
  { value: 'all', label: 'Tutti', kinds: [] },
  { value: 'broker', label: 'Broker', kinds: ['broker'] },
  { value: 'bank', label: 'Banche', kinds: ['bank', 'pension'] },
  { value: 'exchange', label: 'Exchange', kinds: ['exchange'] },
  { value: 'wallet', label: 'Wallet', kinds: ['wallet'] },
];

export const KIND_LABEL: Record<PlatformKindDto, string> = {
  bank: 'Banca',
  broker: 'Broker',
  exchange: 'Exchange',
  wallet: 'Wallet',
  pension: 'Previdenza',
  other: 'Altro',
};

/** Kinds offered when adding a platform of your own, with what each one is for. */
export const PLATFORM_KIND_OPTIONS: readonly { value: PlatformKindDto; icon: string; description: string }[] = [
  { value: 'bank', icon: 'account_balance', description: 'Conti, carte, depositi' },
  { value: 'broker', icon: 'candlestick_chart', description: 'Azioni, ETF, fondi' },
  { value: 'exchange', icon: 'currency_exchange', description: 'Compravendita di crypto' },
  { value: 'wallet', icon: 'wallet', description: 'Crypto custodite da te' },
  { value: 'pension', icon: 'elderly', description: 'Fondi pensione' },
  { value: 'other', icon: 'category', description: 'Tutto il resto' },
];

/** Badge colours offered for a platform of your own (tone names, as the catalogue uses). */
export const PLATFORM_COLORS: readonly { value: MuTone; label: string }[] = [
  { value: 'primary', label: 'Viola' },
  { value: 'tertiary', label: 'Prugna' },
  { value: 'secondary', label: 'Ardesia' },
  { value: 'success', label: 'Verde' },
  { value: 'warning', label: 'Ambra' },
  { value: 'error', label: 'Rosso' },
  { value: 'inverse', label: 'Nero' },
];

/** Short label of an integration method (catalogue subtitles). */
export const METHOD_LABEL: Record<ConnectionMethod, string> = {
  api_key: 'API sola lettura',
  psd2: 'PSD2',
  csv: 'Import CSV',
  screenshot_ai: 'Screenshot letto dall’agente',
  manual: 'Inserimento manuale',
  wallet: 'Indirizzo pubblico, niente chiavi',
};

/** Subtitle of a connection card (3.1). */
export function connectionDetail(c: ConnectionDto): string {
  switch (c.method) {
    case 'api_key':
      return c.verifiedReadOnly ? 'Chiave API · sola lettura' : 'Chiave API';
    case 'psd2':
      return 'Open banking · PSD2';
    case 'csv':
    case 'manual':
      return 'Import manuale';
    case 'screenshot_ai':
      return 'Screenshot letto dall’agente';
    case 'wallet':
      return 'Indirizzo pubblico';
  }
}

/** Logo shapes of the institutions drawn in the mockups; the others get a stable shape from their slug. */
const SHAPES: Record<string, ShapeName> = {
  kraken: 'cookie',
  revolut: 'square',
  'trade-republic': 'flower',
  scalable: 'cookie',
  directa: 'square',
  fineco: 'circle',
  ibkr: 'gem',
  degiro: 'leaf',
  binance: 'gem',
  coinbase: 'leaf',
  ledger: 'flower',
  intesa: 'flower',
  n26: 'pill',
  'fondo-pensione': 'clover',
};
const FALLBACK_SHAPES: readonly ShapeName[] = ['cookie', 'square', 'circle', 'gem', 'leaf', 'flower'];
const TONES: readonly MuTone[] = ['neutral', 'primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'inverse'];

function toneOf(color: string): MuTone {
  return (TONES as readonly string[]).includes(color) ? (color as MuTone) : 'primary';
}

/** "Banca Sella" → "BS", "N26" → "N2". */
function initialsOf(name: string | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  const text = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2);
  return text.toUpperCase();
}

/**
 * Logo placeholder of a platform. `filled` = strong background (holdings groups, connected cards). Platforms added by
 * the user may come without slug or initials: the id and the name stand in.
 */
export function platformMark(
  p: Pick<PlatformDto, 'slug' | 'initials' | 'color'> & { id?: string; name?: string },
  filled = false,
): PlatformMark {
  const slug = p.slug || p.id || p.name || '';
  const hash = [...slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const tone = toneOf(p.color);
  return {
    initials: p.initials || initialsOf(p.name),
    shape: SHAPES[slug] ?? FALLBACK_SHAPES[hash % FALLBACK_SHAPES.length],
    tone,
    filled: filled && tone !== 'inverse',
  };
}

/** Colour of a platform in the 3.3 stacked bar and legend. */
export function platformColor(color: string): string {
  const tone = toneOf(color);
  if (tone === 'inverse') return 'var(--mu-inverse-surface)';
  return tone === 'neutral' ? 'var(--mu-outline)' : `var(--mu-${tone})`;
}

/** Placeholder for holdings without a platform. */
export const NO_PLATFORM = { id: 'none', slug: 'none', name: 'Altro', initials: '·', color: 'secondary' } as const;
