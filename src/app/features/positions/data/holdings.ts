import { HoldingDto } from '../../../core/data/portfolio.models';
import { formatEuro, formatNumber, formatPercent } from '../../../shared/format';
import { instrumentGlyph } from './instruments';

/** Quantity with as many decimals as it needs: "61,2", "0,0058", "2,8". */
export function formatQty(q: number): string {
  const abs = Math.abs(q);
  const decimals = abs >= 100 ? 0 : abs >= 1 ? 2 : Math.min(8, Math.max(2, 3 - Math.floor(Math.log10(abs || 1))));
  const text = formatNumber(q, { decimals });
  return text.includes(',') ? text.replace(/0+$/, '').replace(/,$/, '') : text;
}

/** Unit of a security: the ticker for crypto, "quote" for funds. */
export function holdingUnit(h: Pick<HoldingDto, 'instrument'>): string {
  const i = h.instrument;
  if (!i) return '';
  switch (i.kind) {
    case 'crypto':
      return i.ticker;
    case 'stock':
      return 'az.';
    case 'bond':
      return 'pz';
    default:
      return 'quote';
  }
}

/** "0,0495 BTC" / "61,2 quote · VWCE". */
function quantityText(h: HoldingDto): string {
  const unit = holdingUnit(h);
  const qty = `${formatQty(h.quantity ?? 0)} ${unit}`;
  return h.instrument && h.instrument.kind !== 'crypto' ? `${qty} · ${h.instrument.ticker}` : qty;
}

/** Location with the deposit rate after the first part: "Conto deposito 2,25% · Salvadanaio". */
function locationText(h: HoldingDto): string {
  if (h.kind !== 'deposit' || h.interestRate === null) return h.location;
  const [first, ...rest] = (h.location || DEFAULT_LOCATION.deposit).split(' · ');
  return [`${first} ${formatPercent(h.interestRate, { decimals: 2 })}`, ...rest].join(' · ');
}

/** 3.3 row supporting text. */
export function holdingSupporting(h: HoldingDto): string {
  const parts = h.kind === 'security' ? [quantityText(h), h.location] : [locationText(h) || DEFAULT_LOCATION[h.kind]];
  return parts.filter(Boolean).join(' · ');
}

/** 3.4 hero first line: quantity, or the kind ("Conto deposito 2,25%") and its detail, plus the platform. */
export function holdingHeroLine(h: HoldingDto): string {
  if (h.kind === 'security') return [quantityText(h), h.platform?.name].filter(Boolean).join(' · ');
  const kind = HOLDING_KINDS[h.kind].label;
  const rate = h.kind === 'deposit' && h.interestRate !== null ? ` ${formatPercent(h.interestRate, { decimals: 2 })}` : '';
  return [kind + rate, h.location !== kind ? h.location : '', h.platform?.name].filter(Boolean).join(' · ');
}

/** Kinds of positions added by hand (no catalogue instrument). */
export type ManualHoldingKind = Exclude<HoldingDto['kind'], 'security'>;

/** How each kind of position is named and explained, the same on every screen (3.3, 3.4, 3.6). */
export interface HoldingKindInfo {
  label: string;
  /** One line: what it is. */
  description: string;
  /** Typical examples. */
  example: string;
  icon: string;
}

export const HOLDING_KINDS: Record<HoldingDto['kind'], HoldingKindInfo> = {
  security: {
    label: 'Titolo',
    description: 'ETF, azioni, obbligazioni, crypto: il valore segue il prezzo di mercato',
    example: 'es. VWCE, Bitcoin',
    icon: 'show_chart',
  },
  cash: {
    label: 'Conto corrente',
    description: 'Soldi disponibili subito',
    example: 'es. conto in banca, carta prepagata, contanti',
    icon: 'account_balance',
  },
  deposit: {
    label: 'Conto deposito',
    description: 'Soldi vincolati o che maturano interessi',
    example: 'es. conto deposito al 3%, libretto postale',
    icon: 'lock',
  },
  manual: {
    label: 'Altro bene',
    description: 'Casa, auto, oro, oggetti da collezione',
    example: 'il valore lo inserisci e aggiorni tu',
    icon: 'diamond',
  },
};

/** The kinds offered when adding a position by hand, in order. */
export const MANUAL_HOLDING_KINDS: readonly ManualHoldingKind[] = ['cash', 'deposit', 'manual'];

const DEFAULT_LOCATION: Record<HoldingDto['kind'], string> = {
  security: '',
  cash: HOLDING_KINDS.cash.label,
  deposit: HOLDING_KINDS.deposit.label,
  manual: HOLDING_KINDS.manual.label,
};

/** Glyph of the 3.3 row avatar. */
export function holdingGlyph(h: HoldingDto): string {
  if (h.kind === 'cash') return '€';
  if (h.kind === 'deposit') return '%';
  return instrumentGlyph(h.instrument?.ticker, h.name);
}

/** "9.120 €/BTC", "73,28 €/quota". */
export function unitPriceText(price: number, h: Pick<HoldingDto, 'instrument'>): string {
  const unit = holdingUnit(h);
  const per = unit === 'quote' ? 'quota' : unit === 'az.' ? 'azione' : unit;
  const text = formatEuro(price, { decimals: Math.abs(price) >= 100 ? 0 : 2, symbol: 'suffix' });
  return per ? `${text}/${per}` : text;
}
