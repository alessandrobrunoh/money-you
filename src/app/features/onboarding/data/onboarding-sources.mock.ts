import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTone } from '../../../shared/ui/tone/tone';

/** How a platform is linked: read-only API / open banking (`connect`) or file import (`import`). */
export type SourceMethod = 'connect' | 'import';

export interface DataSource {
  readonly id: string;
  readonly name: string;
  /** Connection type, shown under the name. */
  readonly kind: string;
  readonly method: SourceMethod;
  readonly initials: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  readonly filled: boolean;
  /** White note at the bottom of featured cards. */
  readonly note?: string;
  readonly noteIcon?: string;
}

/** 1.3 "Le più usate": the three featured platforms of the mockup. */
export const FEATURED_SOURCES: readonly DataSource[] = [
  {
    id: 'kraken',
    name: 'Kraken',
    kind: 'Chiave API in sola lettura',
    method: 'connect',
    initials: 'K',
    shape: 'cookie',
    tone: 'primary',
    filled: true,
    note: 'Vede i saldi. Non può fare ordini né prelievi.',
    noteIcon: 'lock',
  },
  {
    id: 'revolut',
    name: 'Revolut',
    kind: 'Open banking (PSD2)',
    method: 'connect',
    initials: 'R',
    shape: 'square',
    tone: 'inverse',
    filled: false,
    note: 'Consenso della banca, da rinnovare ogni 180 giorni.',
    noteIcon: 'info',
  },
  {
    id: 'trade-republic',
    name: 'Trade Republic',
    kind: 'Export CSV/PDF o screenshot',
    method: 'import',
    initials: 'T',
    shape: 'flower',
    tone: 'tertiary',
    filled: false,
    note: "Nessuna API pubblica per i titoli: l'agente legge CSV, PDF o screenshot.",
    noteIcon: 'info',
  },
];

/** A slice of the "400+" catalogue, searched from the search bar. */
export const CATALOGUE_SOURCES: readonly DataSource[] = [
  { id: 'fineco', name: 'Fineco', kind: 'Open banking (PSD2)', method: 'connect', initials: 'F', shape: 'square', tone: 'primary', filled: false },
  { id: 'intesa', name: 'Intesa Sanpaolo', kind: 'Open banking (PSD2)', method: 'connect', initials: 'IS', shape: 'circle', tone: 'success', filled: false },
  { id: 'unicredit', name: 'UniCredit', kind: 'Open banking (PSD2)', method: 'connect', initials: 'U', shape: 'circle', tone: 'error', filled: false },
  { id: 'n26', name: 'N26', kind: 'Open banking (PSD2)', method: 'connect', initials: 'N', shape: 'square', tone: 'neutral', filled: false },
  { id: 'directa', name: 'Directa SIM', kind: 'Export CSV', method: 'import', initials: 'D', shape: 'flower', tone: 'secondary', filled: false },
  { id: 'degiro', name: 'DEGIRO', kind: 'Export CSV/PDF', method: 'import', initials: 'DG', shape: 'gem', tone: 'secondary', filled: false },
  { id: 'scalable', name: 'Scalable Capital', kind: 'Export CSV/PDF o screenshot', method: 'import', initials: 'S', shape: 'clover', tone: 'tertiary', filled: false },
  { id: 'interactive-brokers', name: 'Interactive Brokers', kind: 'Flex Query in sola lettura', method: 'connect', initials: 'IB', shape: 'square', tone: 'error', filled: false },
  { id: 'binance', name: 'Binance', kind: 'Chiave API in sola lettura', method: 'connect', initials: 'B', shape: 'cookie', tone: 'warning', filled: false },
  { id: 'coinbase', name: 'Coinbase', kind: 'Chiave API in sola lettura', method: 'connect', initials: 'C', shape: 'circle', tone: 'primary', filled: false },
  { id: 'bitpanda', name: 'Bitpanda', kind: 'Chiave API in sola lettura', method: 'connect', initials: 'BP', shape: 'burst', tone: 'success', filled: false },
  { id: 'satispay', name: 'Satispay', kind: 'Export CSV', method: 'import', initials: 'SP', shape: 'pill', tone: 'error', filled: false },
  { id: 'poste', name: 'BancoPosta', kind: 'Open banking (PSD2)', method: 'connect', initials: 'BP', shape: 'square', tone: 'warning', filled: false },
  { id: 'moneyfarm', name: 'Moneyfarm', kind: 'Export PDF o screenshot', method: 'import', initials: 'M', shape: 'leaf', tone: 'success', filled: false },
];
