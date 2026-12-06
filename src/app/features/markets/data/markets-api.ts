import { Injectable, computed, inject, resource } from '@angular/core';
import { ApiClient } from '../../../core/api/api-client';
import { PortfolioStore } from '../../../core/data/portfolio-store';
import {
  AssetPeriod,
  INDEX_PROXIES,
  InstrumentDto,
  MarketIndex,
  PERIOD_DAYS,
  PriceSeriesDto,
  closeAt,
  daysAgo,
} from './markets.models';

type PriceBar = PriceSeriesDto['bars'][number];

/** A held instrument: quantities summed over the holdings that point to it. */
export interface HeldAsset {
  instrumentId: string;
  ticker: string;
  kind: string;
  name: string;
  quantity: number;
  price: number;
  changePctDay: number;
}

/**
 * 2.5 Mercati data: the account's instruments (from `PortfolioStore` holdings), a year of daily closes for each
 * (`/instruments/{id}/prices`) for the week / month / year changes, and the index tiles (`/instruments?q=`).
 * Provided by the page.
 */
@Injectable()
export class MarketsApi {
  private readonly client = inject(ApiClient);
  private readonly portfolio = inject(PortfolioStore);

  /** Held instruments, largest position first. */
  readonly held = computed<HeldAsset[]>(() => {
    const byId = new Map<string, HeldAsset & { value: number }>();
    for (const h of this.portfolio.holdings()) {
      if (!h.instrument || h.closedAt || h.quantity === null || h.price === null) continue;
      const a = byId.get(h.instrument.id);
      if (a) {
        a.quantity += h.quantity;
        a.value += h.value;
      } else {
        byId.set(h.instrument.id, {
          instrumentId: h.instrument.id,
          ticker: h.instrument.ticker,
          kind: h.instrument.kind,
          name: h.name,
          quantity: h.quantity,
          price: h.price,
          changePctDay: h.changePctDay ?? 0,
          value: h.value,
        });
      }
    }
    return [...byId.values()].sort((a, b) => b.value - a.value);
  });

  private readonly heldIds = computed(() => this.held().map((a) => a.instrumentId).sort().join(','), {
    equal: (a, b) => a === b,
  });

  /** Daily closes of the last year per held instrument. */
  private readonly pricesRes = resource({
    params: () => this.heldIds() || undefined,
    loader: async ({ params }) => {
      const from = daysAgo(366);
      const entries = await Promise.all(
        params.split(',').map(async (id): Promise<[string, PriceBar[]]> => {
          try {
            const s = await this.client.get<PriceSeriesDto>(`/instruments/${id}/prices`, { from });
            return [id, s.bars];
          } catch {
            return [id, []];
          }
        }),
      );
      return new Map(entries);
    },
  });
  private readonly prices = computed(() => (this.pricesRes.hasValue() ? this.pricesRes.value() : new Map<string, PriceBar[]>()));

  /** Change of an asset over a period, percent (`oggi` = the quote's daily change). */
  change(a: HeldAsset, p: AssetPeriod): number {
    if (p === 'oggi') return a.changePctDay;
    const base = closeAt(this.prices().get(a.instrumentId) ?? [], daysAgo(PERIOD_DAYS[p]));
    return base ? (a.price / base - 1) * 100 : 0;
  }

  /** "Effetto sul tuo portafoglio": what price moves did to the quantities held, in euro and % of the total. */
  effect(p: AssetPeriod): { amount: number; pct: number } {
    const s = this.portfolio.summary();
    if (p === 'oggi') return { amount: s?.dayChange ?? 0, pct: s?.dayChangePct ?? 0 };
    const cutoff = daysAgo(PERIOD_DAYS[p]);
    let amount = 0;
    for (const a of this.held()) {
      const base = closeAt(this.prices().get(a.instrumentId) ?? [], cutoff);
      if (base) amount += a.quantity * (a.price - base);
    }
    const before = this.portfolio.totalValue() - amount;
    return { amount: Math.round(amount * 100) / 100, pct: before > 0 ? (amount / before) * 100 : 0 };
  }

  /** Index tiles: daily change and the last week of closes. */
  private readonly indicesRes = resource({
    loader: async () =>
      Promise.all(
        INDEX_PROXIES.map(async (p): Promise<MarketIndex | null> => {
          try {
            const found = await this.client.get<InstrumentDto[]>('/instruments', { q: p.ticker, limit: 10 });
            const i = found.find((x) => x.ticker.toUpperCase() === p.ticker);
            if (!i) return null;
            const s = await this.client.get<PriceSeriesDto>(`/instruments/${i.id}/prices`, { from: daysAgo(10) });
            return {
              label: p.label,
              symbol: i.ticker.toLowerCase(),
              change: i.quote?.changePctDay ?? 0,
              spark: s.bars.slice(-6).map((b) => b.close),
            };
          } catch {
            return null;
          }
        }),
      ),
  });

  readonly indices = computed<MarketIndex[]>(() =>
    (this.indicesRes.hasValue() ? this.indicesRes.value() : []).filter((i): i is MarketIndex => i !== null),
  );
}
