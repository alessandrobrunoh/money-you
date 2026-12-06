import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { LegendItem, Legend, LineChart, LineSeries, ReferenceLine } from '../../../../shared/charts';
import { formatEuro, formatNumber, formatPercent } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup } from '../../../../shared/ui/button-group/button-group';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { MarketDetailApi } from '../../data/market-detail-api';
import { AlertKind, PRICE_RANGE_OPTIONS, PriceRange, alertNote, tickerLabel } from '../../data/markets.models';

type ListIconTone = 'success' | 'warning' | 'error';

const ALERT_LOOK: Record<AlertKind, { icon: string; shape: 'circle' | 'square' | 'flower'; tone: ListIconTone }> = {
  below: { icon: 'south', shape: 'circle', tone: 'success' },
  above: { icon: 'north', shape: 'square', tone: 'warning' },
  weight: { icon: 'pie_chart', shape: 'flower', tone: 'error' },
};

/** Price in euro with the precision people expect for that magnitude ("9.120 €", "76,20 €"). */
const price = (v: number) => formatEuro(v, { decimals: v >= 1000 ? 0 : 2, symbol: 'suffix' });

/** 2.6 Mercato <asset> — price, range chart, position and price alerts. Route `/markets/:symbol` (lower-case ticker). */
@Component({
  selector: 'mu-market-detail-page',
  imports: [
    RouterLink,
    TopAppBar,
    IconButton,
    Page,
    Amount,
    Badge,
    Card,
    LineChart,
    Legend,
    ButtonGroup,
    SectionHeader,
    Button,
    List,
    ListItem,
    ListIcon,
    Switch,
    BottomActions,
    BottomSheet,
    TextField,
  ],
  providers: [MarketDetailApi],
  templateUrl: './market-detail-page.html',
  styleUrl: './market-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarketDetailPage {
  private readonly portfolio = inject(PortfolioStore);
  protected readonly market = inject(MarketDetailApi);

  /** Route param: the lower-case ticker (`btc`, `eth`, `vwce`…), bound by the router. */
  readonly symbol = input<string>();

  constructor() {
    effect(() => this.market.symbol.set(this.symbol()));
  }

  protected readonly asset = computed(() => {
    const i = this.market.instrument();
    if (!i || !i.quote) return null;
    return { id: i.id, name: i.name, ticker: tickerLabel(i.ticker, i.kind), price: i.quote.price, changePct: i.quote.changePctDay };
  });
  protected readonly notFound = computed(() => this.market.instrument() === null);

  /** Not saved: the API has no watchlist yet. */
  protected readonly favorite = signal(false);

  // ----- Price header -----
  protected readonly day = computed(() => {
    const a = this.asset();
    if (!a) return null;
    const pct = a.changePct;
    const delta = a.price - a.price / (1 + pct / 100);
    return {
      down: pct < 0,
      text: `${formatEuro(delta, { decimals: 2, symbol: 'suffix', signed: true })} · ${formatPercent(pct, { decimals: 2, signed: true })} oggi`,
    };
  });

  // ----- Chart -----
  protected readonly ranges = PRICE_RANGE_OPTIONS;
  protected readonly range = signal<PriceRange>('1m');
  protected readonly series = computed<LineSeries[]>(() => {
    const a = this.asset();
    const values = this.market.series(this.range());
    return a && values.length ? [{ values, area: true, endDot: true, label: a.name }] : [];
  });
  protected readonly references = computed<ReferenceLine[]>(() => {
    const avg = this.market.position()?.avgPrice;
    return avg ? [{ value: avg, color: 'var(--mu-tertiary)' }] : [];
  });
  protected readonly avgLegend = computed<LegendItem[]>(() => {
    const avg = this.market.position()?.avgPrice;
    return avg ? [{ color: 'var(--mu-tertiary)', label: `Tuo prezzo medio ${price(avg)}` }] : [];
  });
  protected readonly chartLabel = computed(() => {
    const values = this.series()[0]?.values ?? [];
    const label = this.ranges.find((r) => r.value === this.range())?.label ?? '';
    if (values.length < 2) return '';
    return `Prezzo ${this.asset()?.name} su ${label}: da ${price(values[0] ?? 0)} a ${price(values[values.length - 1] ?? 0)}`;
  });

  // ----- Position -----
  protected readonly position = computed(() => {
    const a = this.asset();
    const p = this.market.position();
    if (!a || !p) return null;
    const total = this.portfolio.totalValue();
    const pl = p.avgPrice ? (a.price / p.avgPrice - 1) * 100 : null;
    const qtyDecimals = Number.isInteger(p.quantity) ? 0 : p.quantity < 1 ? 4 : 2;
    return {
      avg: p.avgPrice ? formatNumber(p.avgPrice, { decimals: p.avgPrice >= 1000 ? 0 : 2 }) : null,
      weight: `${formatPercent(total > 0 ? (p.value / total) * 100 : 0)} del portafoglio`,
      quantity: formatNumber(p.quantity, { decimals: qtyDecimals }),
      value: formatEuro(p.value, { decimals: 2, symbol: 'suffix' }),
      pl: pl === null ? '—' : formatPercent(pl, { signed: true }),
      plDown: (pl ?? 0) < 0,
    };
  });

  // ----- Alerts -----
  private readonly rowsRevision = signal(0);
  protected readonly alertRows = computed(() =>
    this.market.alerts().map((a) => ({
      id: a.id,
      trackKey: `${a.id}:${this.rowsRevision()}`,
      enabled: a.active,
      note: alertNote(a.kind),
      ...ALERT_LOOK[a.kind],
      headline:
        a.kind === 'weight'
          ? `Peso oltre ${formatNumber(a.threshold)}%`
          : `${a.kind === 'below' ? 'Sotto' : 'Sopra'} ${formatEuro(a.threshold, { decimals: 'auto', symbol: 'suffix' })}`,
    })),
  );
  protected readonly alertError = signal('');

  protected async toggleAlert(id: string, enabled: boolean): Promise<void> {
    this.alertError.set('');
    try {
      await this.market.setAlertActive(id, enabled);
      this.status.set(enabled ? 'Avviso attivato' : 'Avviso disattivato');
    } catch (err) {
      this.alertError.set(errorMessage(err));
      // Re-create the rows so the switch shows the saved state again.
      this.rowsRevision.update((n) => n + 1);
      this.market.reloadAlerts();
    }
  }

  /** Id of the alert being deleted. */
  protected readonly deleting = signal<string | null>(null);

  protected async deleteAlert(id: string): Promise<void> {
    if (this.deleting()) return;
    this.alertError.set('');
    this.deleting.set(id);
    try {
      await this.market.deleteAlert(id);
      this.status.set('Avviso eliminato');
    } catch (err) {
      this.alertError.set(errorMessage(err));
    } finally {
      this.deleting.set(null);
    }
  }

  // ----- New alert sheet -----
  protected readonly sheetOpen = signal(false);
  protected readonly newKind = signal<'below' | 'above'>('below');
  protected readonly newKindOptions = [
    { value: 'below' as const, label: 'Sotto' },
    { value: 'above' as const, label: 'Sopra' },
  ];
  protected readonly newPrice = signal('');
  private readonly parsedPrice = computed(() => {
    const raw = this.newPrice().trim().replace(/\./g, '').replace(',', '.');
    const v = Number(raw);
    return raw && Number.isFinite(v) && v > 0 ? v : null;
  });
  protected readonly createError = signal<string | null>(null);
  protected readonly newPriceError = computed(() => {
    if (this.createError()) return this.createError();
    if (!this.newPrice().trim()) return null;
    return this.parsedPrice() === null ? 'Inserisci un prezzo valido' : null;
  });
  protected readonly creating = signal(false);
  protected readonly canCreate = computed(() => this.parsedPrice() !== null && !this.creating());

  protected openNewAlert(): void {
    const a = this.asset();
    if (!a) return;
    this.newKind.set('below');
    this.createError.set(null);
    this.newPrice.set(String(niceRound(a.price * 0.9)).replace('.', ','));
    this.sheetOpen.set(true);
  }

  protected suggest(kind: 'below' | 'above'): void {
    const a = this.asset();
    this.newKind.set(kind);
    this.createError.set(null);
    if (a) this.newPrice.set(String(niceRound(a.price * (kind === 'below' ? 0.9 : 1.15))).replace('.', ','));
  }

  protected async createAlert(): Promise<void> {
    const threshold = this.parsedPrice();
    if (threshold === null || this.creating()) return;
    this.creating.set(true);
    this.createError.set(null);
    try {
      await this.market.createAlert(this.newKind(), threshold);
      this.sheetOpen.set(false);
      this.status.set('Avviso creato');
    } catch (err) {
      this.createError.set(errorMessage(err));
    } finally {
      this.creating.set(false);
    }
  }

  // ----- Refresh -----
  protected readonly refreshing = computed(() => this.market.loading());
  protected readonly status = signal('');

  protected refresh(): void {
    this.status.set('');
    this.market.reload();
    this.status.set('Prezzi aggiornati');
  }
}

/** Round to two significant digits (9.765 → 9.800, 76,3 → 76). */
function niceRound(v: number): number {
  const step = 10 ** Math.max(-2, Math.floor(Math.log10(v)) - 1);
  return Math.round(Math.round(v / step) * step * 100) / 100;
}
