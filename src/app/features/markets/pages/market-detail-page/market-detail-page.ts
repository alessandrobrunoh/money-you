import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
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
import { AlertKind, PRICE_RANGE_OPTIONS, PriceAlert, PriceRange, findAsset, priceSeries } from '../../data/markets.mock';

type ListIconTone = 'success' | 'warning' | 'error';

const ALERT_LOOK: Record<AlertKind, { icon: string; shape: 'circle' | 'square' | 'flower'; tone: ListIconTone }> = {
  below: { icon: 'south', shape: 'circle', tone: 'success' },
  above: { icon: 'north', shape: 'square', tone: 'warning' },
  weight: { icon: 'pie_chart', shape: 'flower', tone: 'error' },
};

/** Price in euro with the precision people expect for that magnitude ("9.120 €", "76,20 €"). */
const price = (v: number) => formatEuro(v, { decimals: v >= 1000 ? 0 : 2, symbol: 'suffix' });

/** 2.6 Mercato <asset> — price, range chart, position and price alerts. Route `/markets/:symbol`. */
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
  templateUrl: './market-detail-page.html',
  styleUrl: './market-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarketDetailPage {
  private readonly portfolio = inject(PortfolioStore);
  private readonly destroyRef = inject(DestroyRef);

  /** Route param (`btc`, `eth`, `vwce`…), bound by the router. */
  readonly symbol = input<string>();

  protected readonly asset = computed(() => findAsset(this.symbol()));

  protected readonly favorite = signal(false);

  // ----- Price header -----
  protected readonly day = computed(() => {
    const a = this.asset();
    if (!a) return null;
    const pct = a.change.oggi;
    const delta = a.dayDelta ?? a.price - a.price / (1 + pct / 100);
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
    return a ? [{ values: priceSeries(a, this.range()), area: true, endDot: true, label: a.name }] : [];
  });
  protected readonly references = computed<ReferenceLine[]>(() => {
    const p = this.asset()?.position;
    return p ? [{ value: p.avgPrice, color: 'var(--mu-tertiary)' }] : [];
  });
  protected readonly avgLegend = computed<LegendItem[]>(() => {
    const p = this.asset()?.position;
    return p ? [{ color: 'var(--mu-tertiary)', label: `Tuo prezzo medio ${price(p.avgPrice)}` }] : [];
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
    const p = a?.position;
    if (!a || !p) return null;
    const value = p.quantity * a.price;
    const pl = (a.price / p.avgPrice - 1) * 100;
    const qtyDecimals = Number.isInteger(p.quantity) ? 0 : p.quantity < 1 ? 4 : 2;
    return {
      avg: formatNumber(p.avgPrice, { decimals: p.avgPrice >= 1000 ? 0 : 2 }),
      weight: `${formatPercent((value / this.portfolio.totalValue()) * 100)} del portafoglio`,
      quantity: formatNumber(p.quantity, { decimals: qtyDecimals }),
      value: formatEuro(value, { decimals: 2, symbol: 'suffix' }),
      pl: formatPercent(pl, { signed: true }),
      plDown: pl < 0,
    };
  });

  // ----- Alerts (local state, reset when the symbol changes) -----
  protected readonly alerts = linkedSignal<PriceAlert[]>(() => this.asset()?.alerts.map((a) => ({ ...a })) ?? []);
  protected readonly alertRows = computed(() =>
    this.alerts().map((a) => ({
      ...a,
      ...ALERT_LOOK[a.kind],
      headline:
        a.kind === 'weight'
          ? `Peso oltre ${formatNumber(a.threshold)}%`
          : `${a.kind === 'below' ? 'Sotto' : 'Sopra'} ${formatEuro(a.threshold, { decimals: 'auto', symbol: 'suffix' })}`,
    })),
  );

  protected toggleAlert(id: string, enabled: boolean): void {
    this.alerts.update((list) => list.map((a) => (a.id === id ? { ...a, enabled } : a)));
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
  protected readonly newPriceError = computed(() => {
    if (!this.newPrice().trim()) return null;
    return this.parsedPrice() === null ? 'Inserisci un prezzo valido' : null;
  });
  protected readonly canCreate = computed(() => this.parsedPrice() !== null);

  protected openNewAlert(): void {
    const a = this.asset();
    if (!a) return;
    this.newKind.set('below');
    this.newPrice.set(String(niceRound(a.price * 0.9)).replace('.', ','));
    this.sheetOpen.set(true);
  }

  protected suggest(kind: 'below' | 'above'): void {
    const a = this.asset();
    this.newKind.set(kind);
    if (a) this.newPrice.set(String(niceRound(a.price * (kind === 'below' ? 0.9 : 1.15))).replace('.', ','));
  }

  protected createAlert(): void {
    const threshold = this.parsedPrice();
    if (threshold === null) return;
    const kind = this.newKind();
    this.alerts.update((list) => [
      ...list,
      {
        id: `new-${Date.now()}`,
        kind,
        threshold,
        note: kind === 'below' ? 'Occasione di acquisto' : 'Valuta presa di profitto',
        enabled: true,
      },
    ]);
    this.sheetOpen.set(false);
    this.status.set('Avviso creato');
  }

  // ----- Refresh -----
  protected readonly refreshing = signal(false);
  protected readonly status = signal('');

  protected refresh(): void {
    this.refreshing.set(true);
    this.status.set('');
    const t = setTimeout(() => {
      this.refreshing.set(false);
      this.status.set('Prezzi aggiornati');
    }, 900);
    this.destroyRef.onDestroy(() => clearTimeout(t));
  }
}

/** Round to two significant digits (9.765 → 9.800, 76,3 → 76). */
function niceRound(v: number): number {
  const step = 10 ** Math.max(-2, Math.floor(Math.log10(v)) - 1);
  return Math.round(Math.round(v / step) * step * 100) / 100;
}
