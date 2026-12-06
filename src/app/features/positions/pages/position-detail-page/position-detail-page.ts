import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Legend, LegendItem, LineChart, LineSeries, ProgressRing } from '../../../../shared/charts';
import { EuroPipe, formatEuro, formatPercent } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { parseItNumber, toFieldText } from '../../data/parse-number';
import {
  ChartRange,
  PORTFOLIO_TOTAL,
  PositionEvent,
  PositionEventKind,
  findPosition,
} from '../../data/positions.mock';

const EVENT_ICONS: Record<PositionEventKind, { icon: string; shape: ShapeName; tone: MuTone }> = {
  buy: { icon: 'add_shopping_cart', shape: 'circle', tone: 'success' },
  sell: { icon: 'sell', shape: 'circle', tone: 'warning' },
  update: { icon: 'edit', shape: 'square', tone: 'secondary' },
  move: { icon: 'swap_horiz', shape: 'flower', tone: 'secondary' },
  interest: { icon: 'savings', shape: 'cookie', tone: 'success' },
  deposit: { icon: 'south_west', shape: 'circle', tone: 'success' },
  withdraw: { icon: 'north_east', shape: 'circle', tone: 'secondary' },
};

const RANGE_LABELS: Record<ChartRange, string> = {
  '3m': 'negli ultimi 3 mesi',
  '1a': "nell'ultimo anno",
  tutto: 'dal primo acquisto',
};

/** 3.4 Dettaglio posizione — value chart, prices, weight vs target and history of one position. */
@Component({
  selector: 'mu-position-detail-page',
  imports: [
    RouterLink,
    EuroPipe,
    TopAppBar,
    IconButton,
    Menu,
    Page,
    Card,
    Amount,
    Badge,
    LineChart,
    Legend,
    ButtonGroup,
    ProgressRing,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    BottomActions,
    Button,
    BottomSheet,
    TextField,
  ],
  templateUrl: './position-detail-page.html',
  styleUrl: './position-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PositionDetailPage {
  /** Route param `:id`. */
  readonly id = input<string>();

  protected readonly position = computed(() => findPosition(this.id()));

  /** Current value (editable with "Aggiorna valore"). */
  protected readonly value = linkedSignal(() => this.position()?.value ?? 0);
  protected readonly events = linkedSignal<PositionEvent[]>(() => [...(this.position()?.events ?? [])]);

  protected readonly range = signal<ChartRange>('tutto');
  protected readonly rangeOptions: ButtonGroupOption<ChartRange>[] = [
    { value: '3m', label: '3M' },
    { value: '1a', label: '1A' },
    { value: 'tutto', label: 'Tutto' },
  ];

  private readonly rangeData = computed(() => {
    const p = this.position();
    if (!p) return { valore: [], versato: [] };
    const { valore, versato } = p.history[this.range()];
    // the last point always follows the current (possibly updated) value
    return { valore: [...valore.slice(0, -1), this.value()], versato };
  });

  protected readonly series = computed<LineSeries[]>(() => {
    const { valore, versato } = this.rangeData();
    const lines: LineSeries[] = [{ values: valore, area: true, endDot: true, label: 'Valore' }];
    if (versato.length) {
      lines.push({
        values: versato,
        color: 'var(--mu-on-primary-container)',
        width: 2,
        dashed: true,
        opacity: 0.53,
        label: 'Versato',
      });
    }
    return lines;
  });

  protected readonly legend = computed<LegendItem[]>(() =>
    this.position()?.cash
      ? [{ color: 'var(--mu-primary)', label: 'Saldo' }]
      : [
          { color: 'var(--mu-primary)', label: 'Valore' },
          { color: 'rgb(33 0 93 / 53%)', label: 'Versato' },
        ],
  );

  /** Gain for the selected range: since the first purchase, or change of (value − paid-in). */
  protected readonly gain = computed(() => {
    const p = this.position();
    if (!p) return { amount: 0, pct: 0, label: '' };
    const { valore, versato } = this.rangeData();
    let amount: number;
    let base: number;
    if (p.cash) {
      amount = valore[valore.length - 1] - valore[0];
      base = valore[0];
    } else if (this.range() === 'tutto') {
      amount = this.value() - p.invested;
      base = p.invested;
    } else {
      amount = valore[valore.length - 1] - versato[versato.length - 1] - (valore[0] - versato[0]);
      base = valore[0];
    }
    const label = p.cash && this.range() === 'tutto' ? "dall'apertura" : RANGE_LABELS[this.range()];
    return { amount, pct: base ? (amount / base) * 100 : 0, label };
  });

  protected readonly gainText = computed(() => {
    const g = this.gain();
    return `${formatEuro(g.amount, { decimals: 2, signed: true })} · ${formatPercent(g.pct, { signed: true })}`;
  });

  /** Share of the whole portfolio vs the plan target. */
  protected readonly weight = computed(() => {
    const p = this.position();
    const pct = (this.value() / PORTFOLIO_TOTAL) * 100;
    const target = p?.targetPct ?? 0;
    const tolerance = Math.max(target * 0.15, 0.2);
    const state: 'above' | 'below' | 'ok' = pct > target + tolerance ? 'above' : pct < target - tolerance ? 'below' : 'ok';
    const view = {
      above: { tone: 'error' as const, color: 'var(--mu-error)', title: 'Peso attuale sopra il target' },
      below: { tone: 'warning' as const, color: 'var(--mu-warning)', title: 'Peso attuale sotto il target' },
      ok: { tone: 'success' as const, color: 'var(--mu-success)', title: 'Peso in linea con il target' },
    }[state];
    return {
      pct,
      target,
      // ring scale: 3× the target, as in the mockup (4,3% on a 2% target ≈ 72%)
      max: Math.max(target * 3, pct),
      text: formatPercent(pct),
      sub: `Target ${formatPercent(target, { decimals: target % 1 ? 1 : 0 })} · aggiornato 2 giorni fa`,
      ...view,
    };
  });

  protected readonly eventIcon = EVENT_ICONS;

  protected readonly newPurchaseQuery = computed(() => {
    const id = this.position()?.instrumentId;
    return id ? { instrument: id } : {};
  });

  /* ───────── more menu ───────── */
  protected readonly menuItems: MenuItem<string>[] = [
    { value: 'move', label: 'Sposta su un altro conto', icon: 'swap_horiz' },
    { value: 'export', label: 'Esporta storico', icon: 'download' },
    { value: 'delete', label: 'Elimina posizione', icon: 'delete', danger: true },
  ];

  /* ───────── "Aggiorna valore" sheet ───────── */
  protected readonly sheetOpen = signal(false);
  protected readonly draft = signal('');
  protected readonly draftValue = computed(() => parseItNumber(this.draft()));
  protected readonly draftError = computed(() =>
    this.draft() && !(this.draftValue() >= 0) ? 'Inserisci un importo valido' : null,
  );

  protected openUpdate(): void {
    this.draft.set(toFieldText(this.value()));
    this.sheetOpen.set(true);
  }

  protected saveUpdate(): void {
    const v = this.draftValue();
    if (!(v >= 0)) return;
    this.value.set(v);
    this.events.update((list) => [{ kind: 'update', title: 'Valore aggiornato', detail: 'oggi · manuale', amount: v }, ...list]);
    this.sheetOpen.set(false);
  }
}
