import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTone } from '../../../shared/ui/tone/tone';

/** How a platform is linked: read-only API / open banking (`connect`) or file import (`import`). */
export type SourceMethod = 'connect' | 'import';

/** `GET /platforms` row (the catalog). */
export interface PlatformDto {
  id: string;
  slug: string;
  name: string;
  /** `bank`, `broker`, `exchange`, `wallet`, `pension`, … */
  kind: string;
  /** `api_key`, `psd2`, `csv`, `screenshot_ai`, `manual`, `wallet`. */
  integrationMethods: string[];
  initials: string;
  color: string;
}

/** `GET /accounts/{id}/connections` row (only the fields 1.3 uses). */
export interface ConnectionDto {
  id: string;
  platformId: string;
  method: string;
  status: string;
}

export interface DataSource {
  /** Platform id in the catalog. */
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  /** Connection type, shown under the name. */
  readonly kind: string;
  readonly method: SourceMethod;
  /** Method sent to `POST /connections`. */
  readonly apiMethod: string;
  readonly initials: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  readonly filled: boolean;
  /** White note at the bottom of featured cards. */
  readonly note?: string;
  readonly noteIcon?: string;
}

/** 1.3 "Le più usate": the three featured platforms of the mockup, with their notes. */
const FEATURED: Record<string, Pick<DataSource, 'shape' | 'filled' | 'note' | 'noteIcon'>> = {
  kraken: { shape: 'cookie', filled: true, note: 'Vede i saldi. Non può fare ordini né prelievi.', noteIcon: 'lock' },
  revolut: { shape: 'square', filled: false, note: 'Consenso della banca, da rinnovare ogni 180 giorni.', noteIcon: 'info' },
  'trade-republic': {
    shape: 'flower',
    filled: false,
    note: "Nessuna API pubblica per i titoli: l'agente legge CSV, PDF o screenshot.",
    noteIcon: 'info',
  },
};
export const FEATURED_SLUGS = Object.keys(FEATURED);

const SHAPES: readonly ShapeName[] = ['square', 'circle', 'flower', 'gem', 'clover', 'cookie', 'burst', 'leaf', 'pill'];
const TONES: readonly MuTone[] = ['neutral', 'primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'inverse'];

const CONNECT_METHODS = ['api_key', 'psd2', 'wallet'];
const IMPORT_METHODS = ['csv', 'screenshot_ai', 'manual'];

function kindLabel(methods: string[], method: string): string {
  switch (method) {
    case 'api_key':
      return 'Chiave API in sola lettura';
    case 'psd2':
      return 'Open banking (PSD2)';
    case 'wallet':
      return 'Indirizzo del wallet';
    case 'manual':
      return 'Inserimento manuale';
    default:
      return methods.includes('screenshot_ai') ? 'Export CSV/PDF o screenshot' : 'Export CSV/PDF';
  }
}

/** Catalog row → card / list row. */
export function toSource(p: PlatformDto): DataSource {
  const connect = CONNECT_METHODS.find((m) => p.integrationMethods.includes(m));
  const apiMethod = connect ?? IMPORT_METHODS.find((m) => p.integrationMethods.includes(m)) ?? 'manual';
  const hash = [...p.slug].reduce((a, c) => a + c.charCodeAt(0), 0);
  const featured = FEATURED[p.slug];
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    kind: kindLabel(p.integrationMethods, apiMethod),
    method: connect ? 'connect' : 'import',
    apiMethod,
    initials: p.initials,
    tone: TONES.includes(p.color as MuTone) ? (p.color as MuTone) : 'neutral',
    shape: featured?.shape ?? SHAPES[hash % SHAPES.length],
    filled: featured?.filled ?? false,
    note: featured?.note,
    noteIcon: featured?.noteIcon,
  };
}
