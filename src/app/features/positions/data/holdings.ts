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
  const [first, ...rest] = (h.location || 'Conto deposito').split(' · ');
  return [`${first} ${formatPercent(h.interestRate, { decimals: 2 })}`, ...rest].join(' · ');
}

/** 3.3 row supporting text. */
export function holdingSupporting(h: HoldingDto): string {
  const parts = h.kind === 'security' ? [quantityText(h), h.location] : [locationText(h) || DEFAULT_LOCATION[h.kind]];
  return parts.filter(Boolean).join(' · ');
}

/** 3.4 hero first line: the supporting text plus the platform. */
export function holdingHeroLine(h: HoldingDto): string {
  const parts = h.kind === 'security' ? [quantityText(h)] : [locationText(h) || DEFAULT_LOCATION[h.kind]];
  return [...parts, h.platform?.name].filter(Boolean).join(' · ');
}

const DEFAULT_LOCATION: Record<HoldingDto['kind'], string> = {
  security: '',
  cash: 'Conto corrente',
  deposit: 'Conto deposito',
  manual: 'Bene manuale',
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
