import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ProgressBar, ProgressRing } from '../../../../shared/charts';
import { formatEuro, formatPercent } from '../../../../shared/format';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { Slider } from '../../../../shared/ui/slider/slider';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { DEFAULT_WIDGET_ID, WIDGET_DEFINITIONS } from '../../data/agent-widgets';

/**
 * 7.13 Widget su misura: the agent's look-through view with a live "what if" scenario. The definition is local
 * (no widgets endpoint yet); exposures come from the active account's holdings.
 */
@Component({
  selector: 'mu-custom-widget-page',
  imports: [
    TopAppBar,
    IconButton,
    Menu,
    Page,
    ListIcon,
    Card,
    ProgressRing,
    ProgressBar,
    Slider,
    Callout,
    BottomActions,
    Button,
  ],
  templateUrl: './custom-widget-page.html',
  styleUrl: './custom-widget-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CustomWidgetPage {
  private readonly portfolio = inject(PortfolioStore);
  private readonly router = inject(Router);

  /** Route param `:id` (component input binding). */
  readonly id = input<string>(DEFAULT_WIDGET_ID);

  protected readonly widget = computed(() => WIDGET_DEFINITIONS[this.id()] ?? WIDGET_DEFINITIONS[DEFAULT_WIDGET_ID]);

  /** Value held in the active account per ticker. */
  private readonly heldByTicker = computed(() => {
    const map = new Map<string, number>();
    for (const h of this.portfolio.holdings()) {
      const t = h.instrument?.ticker;
      if (t) map.set(t, (map.get(t) ?? 0) + h.value);
    }
    return map;
  });

  /** Direct holding of the stock, then the ETFs you hold that contain it (look-through value = ETF value × weight). */
  private readonly exposureRows = computed(() => {
    const w = this.widget();
    const held = this.heldByTicker();
    const direct = held.get(w.stockTicker) ?? 0;
    const heldEtfs = w.rows.filter((r) => (held.get(r.ticker) ?? 0) > 0);
    const etfs = (heldEtfs.length ? heldEtfs : w.rows).map((r) => ({
      name: r.name,
      ticker: r.ticker,
      color: r.color,
      hint: `${r.ticker} · ${formatPercent(r.weight, { decimals: r.weight ? 1 : 0 })}`,
      value: ((held.get(r.ticker) ?? 0) * r.weight) / 100,
    }));
    const directRow = direct
      ? [{ name: 'Azioni dirette', ticker: w.stockTicker, color: 'var(--mu-secondary)', hint: `${w.stockTicker} · diretto`, value: direct }]
      : [];
    return { direct, etfCount: etfs.filter((r) => r.value > 0).length, rows: [...directRow, ...etfs] };
  });

  protected readonly answer = computed(() => {
    const { direct, etfCount } = this.exposureRows();
    const stock = this.widget().stock;
    const etfs = etfCount === 1 ? 'uno dei tuoi ETF' : `${etfCount} dei tuoi ETF`;
    if (direct && etfCount) return `Hai azioni ${stock} dirette ed è anche dentro ${etfs}. Ti ho preparato una vista:`;
    if (direct) return `Hai azioni ${stock} dirette, ma non è dentro i tuoi ETF. Ti ho preparato una vista:`;
    if (etfCount) return `Non hai azioni ${stock} dirette, ma è dentro ${etfs}. Ti ho preparato una vista:`;
    return `Non sei esposto a ${stock}, né direttamente né tramite i tuoi ETF.`;
  });

  protected readonly exposure = computed(() => this.exposureRows().rows.reduce((s, r) => s + r.value, 0));
  protected readonly exposurePct = computed(() => {
    const total = this.portfolio.totalValue();
    return total ? (this.exposure() / total) * 100 : 0;
  });
  protected readonly maxRow = computed(() => Math.max(0, ...this.exposureRows().rows.map((r) => r.value)));

  protected readonly rows = computed(() =>
    this.exposureRows().rows.map((r) => ({
      ...r,
      valueLabel: r.value ? formatEuro(r.value) : '—',
      pct: this.maxRow() ? (r.value / this.maxRow()) * 100 : 0,
      muted: r.value === 0,
    })),
  );

  /** Scenario: stock move in %. Resets when the widget changes. */
  protected readonly move = linkedSignal(() => this.widget().scenarioDefault);
  protected readonly effect = computed(() => (this.exposure() * this.move()) / 100);
  protected readonly worstCase = computed(() => Math.abs((this.exposure() * this.widget().scenarioMin) / 100));

  protected readonly formatMove = (v: number) => formatPercent(v, { decimals: 0, signed: true });
  protected readonly moveLabels = computed(() => {
    const w = this.widget();
    return [this.formatMove(w.scenarioMin), '0', this.formatMove(w.scenarioMax)];
  });

  protected readonly euro = formatEuro;
  protected readonly pct = formatPercent;

  protected readonly addedToReport = signal(false);
  protected readonly pinned = signal(false);

  protected readonly menuItems: MenuItem[] = [
    { value: 'refresh', label: 'Aggiorna i dati', icon: 'refresh' },
    { value: 'chat', label: "Chiedi all'agente", icon: 'chat' },
  ];

  protected onMenu(value: string): void {
    if (value === 'refresh') {
      this.portfolio.reload();
      this.move.set(this.widget().scenarioDefault);
    }
    if (value === 'chat') void this.router.navigateByUrl('/agent/chat');
  }
}
