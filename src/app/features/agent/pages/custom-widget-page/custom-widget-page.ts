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
import { CUSTOM_WIDGETS, DEFAULT_WIDGET_ID } from '../../data/agent-b-widgets.mock';

/** 7.13 Widget su misura: the agent's look-through view with a live "what if" scenario. */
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

  protected readonly widget = computed(() => CUSTOM_WIDGETS[this.id()] ?? CUSTOM_WIDGETS[DEFAULT_WIDGET_ID]);

  protected readonly exposure = computed(() => this.widget().rows.reduce((s, r) => s + r.value, 0));
  protected readonly exposurePct = computed(() => (this.exposure() / this.portfolio.totalValue()) * 100);
  protected readonly maxRow = computed(() => Math.max(...this.widget().rows.map((r) => r.value)));

  protected readonly rows = computed(() =>
    this.widget().rows.map((r) => ({
      ...r,
      hint: `${r.ticker} · ${formatPercent(r.weight, { decimals: r.weight ? 1 : 0 })}`,
      valueLabel: r.value ? formatEuro(r.value) : '—',
      pct: (r.value / this.maxRow()) * 100,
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
    if (value === 'refresh') this.move.set(this.widget().scenarioDefault);
    if (value === 'chat') void this.router.navigateByUrl('/agent/chat');
  }
}
