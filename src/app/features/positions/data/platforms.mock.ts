import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../shared/ui/tone/tone';

/** How an institution's logo placeholder is drawn (initial on an expressive shape). */
export interface PlatformMark {
  initials: string;
  shape: ShapeName;
  tone: MuTone;
  filled?: boolean;
}

export type PlatformKind = 'broker' | 'bank' | 'exchange' | 'wallet' | 'pension';

/** An institution of the "Scegli piattaforma" catalogue (3.2). */
export interface CatalogPlatform {
  id: string;
  name: string;
  /** Subtitle: integration type ("Import CSV", "API sola lettura"). */
  detail: string;
  kind: PlatformKind;
  mark: PlatformMark;
  connected?: boolean;
}

/** Catalogue section, in display order (3.2). */
export interface CatalogSection {
  id: string;
  title: string;
  kinds: readonly PlatformKind[];
}

export const CATALOG_SECTIONS: readonly CatalogSection[] = [
  { id: 'broker', title: 'Broker', kinds: ['broker'] },
  { id: 'crypto', title: 'Exchange e wallet', kinds: ['exchange', 'wallet'] },
  { id: 'bank', title: 'Banche e previdenza', kinds: ['bank', 'pension'] },
];

export type CatalogFilter = 'all' | 'broker' | 'bank' | 'exchange' | 'wallet';

export const CATALOG_FILTERS: readonly { value: CatalogFilter; label: string; kinds: readonly PlatformKind[] }[] = [
  { value: 'all', label: 'Tutti', kinds: [] },
  { value: 'broker', label: 'Broker', kinds: ['broker'] },
  { value: 'bank', label: 'Banche', kinds: ['bank', 'pension'] },
  { value: 'exchange', label: 'Exchange', kinds: ['exchange'] },
  { value: 'wallet', label: 'Wallet', kinds: ['wallet'] },
];

export const PLATFORM_CATALOG: readonly CatalogPlatform[] = [
  // Collegati
  { id: 'kraken', name: 'Kraken', detail: 'Exchange · API sola lettura', kind: 'exchange', connected: true, mark: { initials: 'K', shape: 'cookie', tone: 'primary', filled: true } },
  { id: 'revolut', name: 'Revolut', detail: 'Banca · PSD2', kind: 'bank', connected: true, mark: { initials: 'R', shape: 'square', tone: 'inverse' } },
  { id: 'trade-republic', name: 'Trade Republic', detail: 'Broker · import CSV', kind: 'broker', connected: true, mark: { initials: 'T', shape: 'flower', tone: 'tertiary' } },
  // Broker
  { id: 'scalable', name: 'Scalable Capital', detail: 'Import automatico · CSV', kind: 'broker', mark: { initials: 'S', shape: 'cookie', tone: 'primary' } },
  { id: 'directa', name: 'Directa', detail: 'Import CSV', kind: 'broker', mark: { initials: 'D', shape: 'square', tone: 'primary' } },
  { id: 'fineco', name: 'Fineco', detail: 'Open banking + titoli', kind: 'broker', mark: { initials: 'F', shape: 'circle', tone: 'primary' } },
  { id: 'ibkr', name: 'Interactive Brokers', detail: 'Flex Query API', kind: 'broker', mark: { initials: 'I', shape: 'gem', tone: 'primary' } },
  { id: 'degiro', name: 'DEGIRO', detail: 'Import CSV', kind: 'broker', mark: { initials: 'd', shape: 'leaf', tone: 'primary' } },
  // Exchange e wallet
  { id: 'binance', name: 'Binance', detail: 'API sola lettura', kind: 'exchange', mark: { initials: 'B', shape: 'gem', tone: 'warning' } },
  { id: 'coinbase', name: 'Coinbase', detail: 'API sola lettura', kind: 'exchange', mark: { initials: 'C', shape: 'leaf', tone: 'warning' } },
  { id: 'ledger', name: 'Ledger · cold wallet', detail: 'Indirizzo pubblico, niente chiavi', kind: 'wallet', mark: { initials: 'L', shape: 'flower', tone: 'warning' } },
  // Banche e previdenza
  { id: 'intesa', name: 'Intesa Sanpaolo', detail: 'Conto, carte · PSD2', kind: 'bank', mark: { initials: 'I', shape: 'flower', tone: 'secondary' } },
  { id: 'n26', name: 'N26', detail: 'PSD2', kind: 'bank', mark: { initials: 'N', shape: 'pill', tone: 'secondary' } },
  { id: 'pension', name: 'Fondo pensione', detail: 'Inserimento periodico', kind: 'pension', mark: { initials: 'P', shape: 'clover', tone: 'secondary' } },
];

/** A platform the user holds positions on (3.3 groups, 3.4 detail). */
export interface HoldingPlatform {
  id: string;
  name: string;
  /** Colour in the 3.3 stacked bar / legend. */
  color: string;
  mark: PlatformMark;
}

export const HOLDING_PLATFORMS: readonly HoldingPlatform[] = [
  { id: 'kraken', name: 'Kraken', color: 'var(--mu-tertiary)', mark: { initials: 'K', shape: 'cookie', tone: 'tertiary', filled: true } },
  { id: 'trade-republic', name: 'Trade Republic', color: 'var(--mu-primary)', mark: { initials: 'T', shape: 'flower', tone: 'primary', filled: true } },
  { id: 'revolut', name: 'Revolut', color: 'var(--mu-inverse-surface)', mark: { initials: 'R', shape: 'square', tone: 'inverse' } },
];
