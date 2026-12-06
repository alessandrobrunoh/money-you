import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject, resource, signal } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { PortfolioStore } from '../../../core/data/portfolio-store';
import { AlertDto, AlertKind, InstrumentDto, PriceRange, PriceSeriesDto, RANGE_DAYS, daysAgo } from './markets.models';

/**
 * 2.6 data for `/markets/:symbol`, where the param is the lower-case ticker (`btc`, `vwce`): the instrument found
 * with `/instruments?q=`, its daily closes (`/instruments/{id}/prices`), the account's position from the holdings
 * and its price alerts (`/accounts/{a}/alerts`). The page sets `symbol`. Provided by the page.
 */
@Injectable()
export class MarketDetailApi {
  private readonly client = inject(ApiClient);
  private readonly session = inject(SessionService);
  private readonly portfolio = inject(PortfolioStore);

  readonly symbol = signal<string | undefined>(undefined);

  private readonly instrumentRes = resource({
    params: () => this.symbol()?.toLowerCase() || undefined,
    loader: async ({ params: symbol }) => {
      const found = await this.client.get<InstrumentDto[]>('/instruments', { q: symbol, limit: 25 });
      return found.find((i) => i.ticker.toLowerCase() === symbol) ?? null;
    },
  });

  /** `undefined` while loading, `null` when no instrument has that ticker. */
  readonly instrument = computed<InstrumentDto | null | undefined>(() => {
    if (this.instrumentRes.error()) return null;
    return this.instrumentRes.hasValue() ? this.instrumentRes.value() : undefined;
  });

  private readonly pricesRes = httpResource<PriceSeriesDto>(() => {
    const i = this.instrument();
    return i ? api(`/instruments/${i.id}/prices?from=${daysAgo(RANGE_DAYS['5a'])}`) : undefined;
  });
  private readonly bars = computed(() => (this.pricesRes.hasValue() ? this.pricesRes.value().bars : []));

  private readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));
  private readonly alertsRes = httpResource<AlertDto[]>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/alerts`) : undefined;
  });

  readonly alerts = computed(() => {
    const i = this.instrument();
    return i && this.alertsRes.hasValue() ? this.alertsRes.value().filter((a) => a.instrumentId === i.id) : [];
  });

  readonly canWrite = computed(() => this.session.can('portfolio.write'));

  /** Closes for a chart range, ending on the live quote. `1g` is yesterday's close → now. */
  series(range: PriceRange): number[] {
    const bars = this.bars();
    const price = this.instrument()?.quote?.price;
    const from = daysAgo(RANGE_DAYS[range]);
    let values = (range === '1g' ? bars.slice(-2) : bars.filter((b) => b.day >= from)).map((b) => b.close);
    if (price !== undefined && values.length && values[values.length - 1] !== price) values = [...values, price];
    return values.map((v) => Math.round(v * 100) / 100);
  }

  /** The account's position in this instrument, summed over its holdings. */
  readonly position = computed(() => {
    const i = this.instrument();
    if (!i) return null;
    const hs = this.portfolio.holdings().filter((h) => h.instrument?.id === i.id && !h.closedAt && h.quantity);
    if (!hs.length) return null;
    const quantity = hs.reduce((s, h) => s + (h.quantity ?? 0), 0);
    const value = hs.reduce((s, h) => s + h.value, 0);
    const cost = hs.reduce((s, h) => s + (h.cost ?? 0), 0);
    return { quantity, value, avgPrice: quantity > 0 && cost > 0 ? cost / quantity : null };
  });

  async setAlertActive(id: string, active: boolean): Promise<void> {
    await this.client.patch(`/accounts/${this.accountId()}/alerts/${id}`, { active });
    this.alertsRes.reload();
  }

  async createAlert(kind: AlertKind, threshold: number): Promise<void> {
    const i = this.instrument();
    if (!i) return;
    await this.client.post(`/accounts/${this.accountId()}/alerts`, { instrumentId: i.id, kind, threshold });
    this.alertsRes.reload();
  }

  async deleteAlert(id: string): Promise<void> {
    await this.client.delete(`/accounts/${this.accountId()}/alerts/${id}`);
    this.alertsRes.reload();
  }

  reloadAlerts(): void {
    this.alertsRes.reload();
  }

  reload(): void {
    this.instrumentRes.reload();
    this.pricesRes.reload();
    this.alertsRes.reload();
    this.portfolio.reload();
  }

  readonly loading = computed(() => this.instrumentRes.isLoading() || this.pricesRes.isLoading() || this.alertsRes.isLoading());
}
