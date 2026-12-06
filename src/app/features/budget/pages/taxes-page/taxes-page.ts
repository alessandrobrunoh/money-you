import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ChartSegment, DonutChart, StackedBar } from '../../../../shared/charts';
import { EuroPipe, PercentPipe, formatEuro } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  ANNUAL_COSTS,
  ANNUAL_COSTS_PCT,
  TAX_DISCLAIMER,
  TAX_DOCUMENTS,
  TAX_LINES,
  TAX_SUGGESTION,
} from '../../data/taxes.mock';

/** 5.4 Tasse e costi — estimated taxes if selling today, yearly costs, tax return documents. */
@Component({
  selector: 'mu-taxes-page',
  imports: [
    Button,
    Callout,
    Card,
    DonutChart,
    EuroPipe,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Page,
    PercentPipe,
    RouterLink,
    SectionHeader,
    StackedBar,
    TopAppBar,
  ],
  templateUrl: './taxes-page.html',
  styleUrl: './taxes-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxesPage {
  protected readonly taxLines = TAX_LINES;
  protected readonly annualCosts = ANNUAL_COSTS;
  protected readonly annualCostsPct = ANNUAL_COSTS_PCT;
  protected readonly documents = TAX_DOCUMENTS;
  protected readonly suggestion = TAX_SUGGESTION;
  protected readonly disclaimer = TAX_DISCLAIMER;

  protected readonly totalTax = computed(() => TAX_LINES.reduce((s, l) => s + l.tax, 0));
  protected readonly taxSegments: ChartSegment[] = TAX_LINES.filter((l) => l.barColor).map((l) => ({
    value: l.tax,
    color: l.barColor!,
    label: l.label,
  }));
  protected readonly annualTotal = ANNUAL_COSTS.reduce((s, c) => s + c.amount, 0);
  protected readonly annualSegments: ChartSegment[] = ANNUAL_COSTS.map((c) => ({ value: c.amount, color: c.color, label: c.label }));

  protected readonly showSuggestion = signal(true);
  protected readonly exportState = signal<'idle' | 'busy' | 'done'>('idle');

  protected oneDecimal(v: number): string {
    return formatEuro(v, { decimals: 1 });
  }

  /** Mock export of the accountant report (PDF + CSV). */
  protected exportReport(): void {
    if (this.exportState() !== 'idle') return;
    this.exportState.set('busy');
    setTimeout(() => this.exportState.set('done'), 900);
  }
}
