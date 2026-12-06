import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { PortfolioStore } from '../../../core/data/portfolio-store';
import { HoldingDto } from '../../../core/data/portfolio.models';
import { formatNumber, formatPercent } from '../../../shared/format';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** One position inside a category (2.2 "Posizioni in …"). */
export interface CategoryPosition {
  id: string;
  name: string;
  detail: string;
  value: number;
  /** Weight inside the category, percent. */
  weightPct: number;
  icon?: string;
  /** Text glyph instead of an icon (₿, Ξ…). */
  glyph?: string;
  shape: ShapeName;
  /** Colour used by the icon, the mini bar and the donut slice. */
  color: string;
}

/** Yearly cost / tax row (2.2 "Costi e tasse della categoria"). */
export interface CategoryCost {
  label: string;
  detail: string;
  icon: string;
  amount: number;
  /** Impact on the category value, percent (negative). */
  impactPct: number;
}

export interface CategoryDetail {
  /** Lower-case label used in "Posizioni in liquidità". */
  name: string;
  /** Gross return, percent: yearly interest for cash, unrealized gain on cost for securities. */
  grossReturnPct: number;
  /** Sub-label of the return tile. */
  returnBasis: string;
  /** Gross income in euro (interest for a year and/or unrealized gains); net = gross − costs. */
  grossIncome: number;
  positions: CategoryPosition[];
  costs: CategoryCost[];
}

/** `GET /accounts/{a}/taxes`: only the parts the category screen splits per holding. */
interface TaxReportDto {
  stampDuty: { ratePct: number };
  fundCosts: { lines: { holdingId: string; terPct: number; amount: number }[] };
}

const COLORS = ['var(--mu-primary)', 'var(--mu-cat-cash)', 'var(--mu-tertiary)', 'var(--mu-cat-crypto)'];
const SHAPES: ShapeName[] = ['cookie', 'square', 'circle', 'flower'];
const GLYPHS: Record<string, string> = { BTC: '₿', ETH: 'Ξ' };
const INSTRUMENT_ICON: Record<string, string> = {
  etf: 'show_chart',
  stock: 'candlestick_chart',
  bond: 'receipt_long',
  fund: 'pie_chart',
  etc: 'diamond',
  crypto: 'token',
};

function lowerLabel(label: string): string {
  // "Liquidità" → "liquidità", but keep acronyms: "ETF core".
  return label.length > 1 && label[1] === label[1].toUpperCase() ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

function position(h: HoldingDto, i: number, categoryValue: number): CategoryPosition {
  const ticker = h.instrument?.ticker ?? '';
  const platform = h.platform?.name ?? h.location;
  let name = h.name;
  let detail = h.platform ? `${h.platform.name} · ${h.location}` : h.location;
  let icon: string | undefined;
  let glyph: string | undefined;
  if (h.kind === 'cash') icon = 'account_balance';
  else if (h.kind === 'deposit') {
    icon = 'lock';
    if (h.interestRate) detail = `${platform} · ${formatPercent(h.interestRate, { decimals: 2 })}`;
  } else if (h.kind === 'manual') icon = 'edit_note';
  else if (h.instrument?.kind === 'crypto') {
    glyph = GLYPHS[ticker];
    icon = glyph ? undefined : INSTRUMENT_ICON['crypto'];
    if (h.quantity !== null) detail = `${platform} · ${formatNumber(h.quantity, { decimals: h.quantity < 1 ? 4 : 2 })} ${ticker}`;
  } else {
    icon = INSTRUMENT_ICON[h.instrument?.kind ?? ''] ?? 'show_chart';
    if (ticker) name = `${ticker} · ${h.name}`;
  }
  return {
    id: h.id,
    name,
    detail,
    value: h.value,
    weightPct: categoryValue > 0 ? Math.round((h.value / categoryValue) * 1000) / 10 : 0,
    icon,
    glyph,
    shape: SHAPES[i % SHAPES.length],
    color: COLORS[i % COLORS.length],
  };
}

/**
 * 2.2 data: the category's holdings (`PortfolioStore`, from `/accounts/{a}/holdings`) and its share of the yearly
 * costs from `/accounts/{a}/taxes` (fund TER per holding, stamp duty at the server's rate on securities and crypto).
 * Provided by the page.
 */
@Injectable()
export class AllocationDetailApi {
  private readonly session = inject(SessionService);
  private readonly portfolio = inject(PortfolioStore);

  private readonly taxesRes = httpResource<TaxReportDto>(() => {
    const id = this.session.me() ? this.session.activeAccountId() : null;
    return id ? api(`/accounts/${id}/taxes`) : undefined;
  });
  private readonly taxes = computed(() => (this.taxesRes.hasValue() ? this.taxesRes.value() : null));

  detail(categoryKey: string, label: string, categoryValue: number): CategoryDetail {
    const holdings = this.portfolio
      .holdings()
      .filter((h) => h.category?.key === categoryKey && !h.closedAt)
      .sort((a, b) => b.value - a.value);

    const securities = holdings.filter((h) => h.kind === 'security');
    const withCost = securities.filter((h) => h.cost !== null && h.gain !== null);
    const cost = withCost.reduce((s, h) => s + (h.cost ?? 0), 0);
    const gain = withCost.reduce((s, h) => s + (h.gain ?? 0), 0);
    const interest = holdings.reduce((s, h) => s + (h.interestRate ? (h.value * h.interestRate) / 100 : 0), 0);
    const grossIncome = Math.round((gain + interest) * 100) / 100;
    // Return on what was put in: cost of the securities plus the value of cash/deposits.
    const nonSecurities = holdings.filter((h) => h.kind !== 'security').reduce((s, h) => s + h.value, 0);
    const base = cost + nonSecurities;
    const grossReturnPct = base > 0 ? ((gain + interest) / base) * 100 : 0;

    const costs: CategoryCost[] = [];
    const taxes = this.taxes();
    if (taxes && categoryValue > 0) {
      const ids = new Set(holdings.map((h) => h.id));
      const ter = taxes.fundCosts.lines.filter((l) => ids.has(l.holdingId));
      const terAmount = ter.reduce((s, l) => s + l.amount, 0);
      if (terAmount > 0) {
        const terBase = holdings.filter((h) => ter.some((l) => l.holdingId === h.id)).reduce((s, h) => s + h.value, 0);
        const weighted = terBase > 0 ? ter.reduce((s, l) => s + l.terPct * (holdings.find((h) => h.id === l.holdingId)?.value ?? 0), 0) / terBase : 0;
        costs.push({
          label: 'Costi dei fondi (TER)',
          detail: `${formatPercent(weighted, { decimals: 2 })} medio ponderato`,
          icon: 'percent',
          amount: round2(terAmount),
          impactPct: -(terAmount / categoryValue) * 100,
        });
      }
      const stampBase = securities.reduce((s, h) => s + h.value, 0);
      const stamp = (stampBase * taxes.stampDuty.ratePct) / 100;
      if (stamp > 0) {
        costs.push({
          label: 'Imposta di bollo',
          detail: `${formatPercent(taxes.stampDuty.ratePct, { decimals: 2 })} sul controvalore`,
          icon: 'receipt_long',
          amount: round2(stamp),
          impactPct: -(stamp / categoryValue) * 100,
        });
      }
    }

    return {
      name: lowerLabel(label),
      grossReturnPct: Math.round(grossReturnPct * 10) / 10,
      returnBasis: cost > 0 ? "lordo · dall'acquisto" : 'lordo / anno',
      grossIncome,
      positions: holdings.map((h, i) => position(h, i, categoryValue)),
      costs,
    };
  }
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
