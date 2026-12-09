import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { ApiClient, api } from '../../../../core/api/api-client';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { CategoriesStore } from '../../../../core/data/categories-store';
import { categoryColor } from '../../../../core/data/category-colors';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { Legend, LegendItem, LineChart, LineSeries, ProgressRing } from '../../../../shared/charts';
import { EuroPipe, formatEuro, formatPercent } from '../../../../shared/format';
import { Amount } from '../../../../shared/ui/amount/amount';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { CategorySheet } from '../../../../shared/ui/category-sheet/category-sheet';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { KeyValue } from '../../../../shared/ui/key-value/key-value';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { PlatformSheet } from '../../components/platform-sheet/platform-sheet';
import { relativeTime, shortDate } from '../../data/dates';
import { formatQty, holdingHeroLine, holdingUnit, unitPriceText } from '../../data/holdings';
import { parseItNumber, toFieldText } from '../../data/parse-number';
import { KIND_LABEL, NO_PLATFORM, platformMark } from '../../data/platforms';
import { ChartRange, buildSeries, effectiveTransactions, rangeStart } from '../../data/position-history';
import { PositionsApi } from '../../data/positions-api';
import { HoldingDetailDto, PriceSeriesDto, TransactionDto, TxKind } from '../../data/positions.dto';

type EventKind = 'buy' | 'sell' | 'update' | 'move' | 'interest' | 'deposit' | 'withdraw';

interface PositionEvent {
  id: string;
  kind: EventKind;
  title: string;
  detail: string;
  /** `null` = no money involved (shown as "—"). */
  amount: number | null;
  tx: TransactionDto;
  /** Annulled by a later reversal, or the reversal itself: shown struck through, no longer counted. */
  cancelled: boolean;
  /** Can be cancelled with an opposite entry (not a value update, not already cancelled, not a reversal). */
  reversible: boolean;
}

interface PositionMetric {
  label: string;
  value: string;
}

/** Items of the active plan, used for the position's target share. */
interface PlanItemsDto {
  items: { instrumentId: string | null; platformId: string | null; categoryId: string | null; pct: number | null }[];
}

const EVENT_ICONS: Record<EventKind, { icon: string; shape: ShapeName; tone: MuTone }> = {
  buy: { icon: 'add_shopping_cart', shape: 'circle', tone: 'success' },
  sell: { icon: 'sell', shape: 'circle', tone: 'warning' },
  update: { icon: 'edit', shape: 'square', tone: 'secondary' },
  move: { icon: 'swap_horiz', shape: 'flower', tone: 'secondary' },
  interest: { icon: 'savings', shape: 'cookie', tone: 'success' },
  deposit: { icon: 'south_west', shape: 'circle', tone: 'success' },
  withdraw: { icon: 'north_east', shape: 'circle', tone: 'secondary' },
};

const TX_VIEW: Record<TxKind, { kind: EventKind; title: string; sign: 1 | -1 }> = {
  buy: { kind: 'buy', title: 'Acquisto', sign: 1 },
  pac: { kind: 'buy', title: 'PAC mensile', sign: 1 },
  gift: { kind: 'buy', title: 'Regalo', sign: 1 },
  transfer_in: { kind: 'move', title: 'Trasferimento in entrata', sign: 1 },
  sell: { kind: 'sell', title: 'Vendita', sign: 1 },
  transfer_out: { kind: 'move', title: 'Trasferimento in uscita', sign: -1 },
  value_update: { kind: 'update', title: 'Valore aggiornato', sign: 1 },
  interest: { kind: 'interest', title: 'Interessi', sign: 1 },
  dividend: { kind: 'interest', title: 'Dividendo', sign: 1 },
  deposit: { kind: 'deposit', title: 'Versamento', sign: 1 },
  withdrawal: { kind: 'withdraw', title: 'Prelievo', sign: -1 },
  fee: { kind: 'withdraw', title: 'Commissione', sign: -1 },
  tax: { kind: 'withdraw', title: 'Imposta', sign: -1 },
};

/** "Storno acquisto": the entry that cancels `original` (unknown when it is older than the last 20). */
function reversalTitle(original: TransactionDto | undefined): string {
  return original ? `Storno ${TX_VIEW[original.kind].title.toLowerCase()}` : 'Storno';
}

/** Menu value of "Nuova categoria…". */
const NEW_CATEGORY = '__new__';
/** Menu value of "Aggiungi piattaforma…". */
const NEW_PLATFORM = '__new_platform__';

const SOURCE_LABEL: Record<string, string> = {
  manual: 'manuale',
  sync: 'sincronizzato',
  import: 'import',
  plan: 'piano',
  agent: 'agente',
};

const RANGE_LABELS: Record<ChartRange, string> = {
  '3m': 'negli ultimi 3 mesi',
  '1a': "nell'ultimo anno",
  tutto: 'dal primo acquisto',
};

/** 3.4 Dettaglio posizione — value chart, prices, weight vs target and history of one holding. */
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
    ErrorState,
    Amount,
    Badge,
    Callout,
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
    KeyValue,
    CategorySheet,
    PlatformAvatar,
    PlatformSheet,
  ],
  templateUrl: './position-detail-page.html',
  styleUrl: './position-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PositionDetailPage {
  private readonly positions = inject(PositionsApi);
  private readonly store = inject(PortfolioStore);
  private readonly categoriesStore = inject(CategoriesStore);
  private readonly nav = inject(NavigationHistory);
  private readonly snackbar = inject(Snackbar);
  private readonly household = inject(HouseholdStore);
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);

  /** Route param `:id` (holding UUID). */
  readonly id = input<string>();

  protected readonly canWrite = this.positions.canWrite;

  private readonly detailRes = httpResource<HoldingDetailDto>(() => {
    const a = this.positions.accountId();
    const id = this.id();
    return a && id ? api(`/accounts/${a}/holdings/${id}`) : undefined;
  });

  /** Every transaction of the holding (the detail only carries the last 20), for the chart. */
  private readonly txRes = resource({
    params: () => {
      const accountId = this.positions.accountId();
      const id = this.id();
      return accountId && id ? { accountId, id } : undefined;
    },
    loader: ({ params }) => this.positions.transactions(params.id, params.accountId),
  });

  protected readonly position = computed(() => (this.detailRes.hasValue() ? this.detailRes.value() : null));
  protected readonly loading = computed(() => this.detailRes.isLoading() && !this.position());
  protected readonly loadError = computed(() => this.detailRes.error() ?? null);

  /**
   * A 404 usually means the position belongs to another of my accounts (a link opened after switching): find which,
   * so the page can offer to switch instead of a dead end. `null` when it is in none of them.
   */
  private readonly ownerRes = resource({
    params: () => {
      const err = this.loadError();
      const id = this.id();
      const active = this.positions.accountId();
      if (!err || !id || ApiError.from(err).status !== 404) return undefined;
      const others = this.household.accountRows().filter((a) => a.id !== active && a.status !== 'closed');
      return { id, others: others.map((a) => ({ id: a.id, name: a.name })) };
    },
    loader: async ({ params }) => {
      for (const a of params.others) {
        const found = await this.client.get<unknown>(`/accounts/${a.id}/holdings/${params.id}`).then(
          () => true,
          () => false,
        );
        if (found) return a;
      }
      return null;
    },
  });
  protected readonly owner = computed(() => (this.ownerRes.hasValue() ? this.ownerRes.value() : null));
  protected readonly lookingForOwner = computed(() => this.ownerRes.isLoading());

  protected switchToOwner(): void {
    const a = this.owner();
    if (a) void this.session.switchAccount(a.id);
  }

  protected retryLoad(): void {
    this.detailRes.reload();
  }
  private readonly transactions = computed<TransactionDto[]>(() =>
    this.txRes.hasValue() ? this.txRes.value() : (this.position()?.recentTransactions ?? []),
  );
  private readonly firstDay = computed(() => effectiveTransactions(this.transactions())[0]?.tradeDate ?? null);

  private readonly pricesRes = httpResource<PriceSeriesDto>(() => {
    const iid = this.position()?.instrument?.id;
    if (!iid || !this.txRes.hasValue()) return undefined;
    return { url: api(`/instruments/${iid}/prices`), params: { from: rangeStart('tutto', this.firstDay()) } };
  });

  private readonly planRes = httpResource<PlanItemsDto>(() => {
    const a = this.positions.accountId();
    const planId = this.store.summary()?.activePlan?.id;
    return a && planId ? api(`/accounts/${a}/plans/${planId}`) : undefined;
  });

  protected readonly heroLine = computed(() => {
    const p = this.position();
    return p ? holdingHeroLine(p) : '';
  });
  /** "ISIN IE00BK5BQT80 · VWCE": selectable, to copy it into a broker's search. */
  protected readonly identifier = computed(() => {
    const i = this.position()?.instrument;
    if (!i) return '';
    return [i.isin ? `ISIN ${i.isin}` : '', i.ticker].filter(Boolean).join(' · ');
  });
  protected readonly isCash = computed(() => this.position()?.kind === 'cash');
  protected readonly isSecurity = computed(() => this.position()?.kind === 'security');

  protected readonly value = computed(() => this.position()?.value ?? 0);

  /* ───────── chart ───────── */
  protected readonly range = signal<ChartRange>('tutto');
  protected readonly rangeOptions: ButtonGroupOption<ChartRange>[] = [
    { value: '3m', label: '3M' },
    { value: '1a', label: '1A' },
    { value: 'tutto', label: 'Tutto' },
  ];

  private readonly rangeData = computed(() => {
    const p = this.position();
    if (!p) return { valore: [], versato: [] };
    const bars = this.pricesRes.hasValue() ? this.pricesRes.value().bars : [];
    return buildSeries(p, this.transactions(), bars, this.range());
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
    this.rangeData().versato.length
      ? [
          { color: 'var(--mu-primary)', label: 'Valore' },
          { color: 'color-mix(in srgb, var(--mu-on-primary-container) 53%, transparent)', label: 'Versato' },
        ]
      : [{ color: 'var(--mu-primary)', label: 'Saldo' }],
  );

  /** Gain for the selected range: since the first purchase, or change of (value − paid-in). */
  protected readonly gain = computed(() => {
    const p = this.position();
    if (!p) return { amount: 0, pct: 0, label: '' };
    const { valore, versato } = this.rangeData();
    const first = valore[0] ?? 0;
    const last = valore[valore.length - 1] ?? 0;
    let amount: number;
    let base: number;
    if (!versato.length) {
      amount = last - first;
      base = first;
    } else if (this.range() === 'tutto') {
      const invested = p.cost ?? versato[versato.length - 1];
      amount = this.value() - invested;
      base = invested;
    } else {
      amount = last - versato[versato.length - 1] - (first - versato[0]);
      base = first;
    }
    const label = !versato.length && this.range() === 'tutto' ? "dall'apertura" : RANGE_LABELS[this.range()];
    return { amount, pct: base ? (amount / base) * 100 : 0, label };
  });

  protected readonly gainText = computed(() => {
    const g = this.gain();
    return `${formatEuro(g.amount, { decimals: 2, signed: true })} · ${formatPercent(g.pct, { signed: true })}`;
  });

  /* ───────── metrics ───────── */
  protected readonly metrics = computed<PositionMetric[]>(() => {
    const p = this.position();
    if (!p) return [];
    const txs = effectiveTransactions(this.transactions());
    switch (p.kind) {
      case 'security':
        return [
          { label: 'Prezzo medio', value: p.avgPrice === null ? '—' : unitPriceText(p.avgPrice, p) },
          { label: 'Prezzo attuale', value: unitPriceText(p.price ?? p.avgPrice ?? 0, p) },
        ];
      case 'cash': {
        const month = new Date().toISOString().slice(0, 7);
        const sum = (kinds: TxKind[]) =>
          txs.filter((t) => t.tradeDate.startsWith(month) && kinds.includes(t.kind)).reduce((s, t) => s + t.amount, 0);
        return [
          { label: 'Entrate del mese', value: formatEuro(sum(['deposit', 'interest', 'dividend', 'transfer_in'])) },
          { label: 'Uscite del mese', value: formatEuro(sum(['withdrawal', 'fee', 'tax', 'transfer_out'])) },
        ];
      }
      case 'deposit': {
        const interest = txs.filter((t) => t.kind === 'interest').reduce((s, t) => s + t.amount - t.taxes, 0);
        return [
          { label: 'Tasso lordo', value: p.interestRate === null ? '—' : formatPercent(p.interestRate, { decimals: 2 }) },
          { label: 'Interessi maturati', value: formatEuro(interest, { decimals: 2 }) },
        ];
      }
      default: {
        const first = txs[0];
        const last = txs[txs.length - 1];
        return [
          { label: 'Valore iniziale', value: first ? formatEuro(first.amount) : '—' },
          { label: 'Ultimo aggiornamento', value: last ? shortDate(last.tradeDate) : '—' },
        ];
      }
    }
  });

  /* ───────── weight vs target ───────── */

  /**
   * Target share of the whole portfolio: the category target split by the plan items of that category
   * (by value when the position has no item of its own).
   */
  private readonly target = computed<number | null>(() => {
    const p = this.position();
    const cat = this.store.summary()?.allocation.categories.find((c) => c.categoryId === p?.categoryId);
    if (!p || !cat || cat.targetPct === null) return null;
    const items = (this.planRes.hasValue() ? this.planRes.value().items : []).filter((i) => i.categoryId === p.categoryId);
    const own = p.instrument
      ? items.find((i) => i.instrumentId === p.instrument!.id && (!i.platformId || i.platformId === p.platform?.id))
      : undefined;
    const itemsTotal = items.reduce((s, i) => s + (i.pct ?? 0), 0);
    if (own?.pct && itemsTotal > 0) return (cat.targetPct * own.pct) / itemsTotal;
    return cat.value > 0 ? (cat.targetPct * p.value) / cat.value : null;
  });

  protected readonly weight = computed(() => {
    const p = this.position();
    const pct = p?.weightPct ?? 0;
    const target = this.target();
    const asOf = p?.priceAsOf ?? p?.updatedAt;
    const updated = asOf ? `aggiornato ${relativeTime(asOf)}` : '';
    if (target === null) {
      return {
        pct,
        max: Math.max(pct * 2, 1),
        text: formatPercent(pct),
        sub: ['Nessun target nel piano', updated].filter(Boolean).join(' · '),
        tone: 'secondary' as const,
        color: 'var(--mu-secondary)',
        title: 'Peso nel portafoglio',
      };
    }
    const tolerance = Math.max(target * 0.15, 0.2);
    const state: 'above' | 'below' | 'ok' = pct > target + tolerance ? 'above' : pct < target - tolerance ? 'below' : 'ok';
    const view = {
      above: { tone: 'error' as const, color: 'var(--mu-error)', title: 'Peso attuale sopra il target' },
      below: { tone: 'warning' as const, color: 'var(--mu-warning)', title: 'Peso attuale sotto il target' },
      ok: { tone: 'success' as const, color: 'var(--mu-success)', title: 'Peso in linea con il target' },
    }[state];
    const targetText = formatPercent(target, { decimals: Math.round(target * 10) % 10 ? 1 : 0 });
    return {
      pct,
      // ring scale: 3× the target, as in the mockup (4,3% on a 2% target ≈ 72%)
      max: Math.max(target * 3, pct),
      text: formatPercent(pct),
      sub: [`Target ${targetText}`, updated].filter(Boolean).join(' · '),
      ...view,
    };
  });

  /* ───────── history ───────── */
  protected readonly eventIcon = EVENT_ICONS;

  protected readonly events = computed<PositionEvent[]>(() => {
    const p = this.position();
    if (!p) return [];
    const unit = holdingUnit(p);
    return p.recentTransactions.map((t) => {
      const view = TX_VIEW[t.kind];
      const title = t.kind === 'value_update' && p.kind !== 'manual' && p.kind !== 'security' ? 'Saldo aggiornato' : view.title;
      const sign = view.sign < 0 || t.kind === 'sell' ? '−' : '+';
      const what =
        t.quantity !== null && p.kind === 'security'
          ? `${sign}${formatQty(t.quantity)} ${unit}`.trim()
          : (t.note && !t.note.startsWith('Piano') ? t.note : SOURCE_LABEL[t.source] ?? t.source);
      const cancelled = !!(t.reversedBy || t.reversalOf);
      const status = t.reversalOf ? ' · storno' : t.reversedBy ? ' · annullato' : '';
      const amount = t.kind === 'transfer_in' || t.kind === 'transfer_out' ? null : t.amount * view.sign;
      return {
        id: t.id,
        kind: view.kind,
        // a reversal carries the opposite kind (a sale for a purchase): name it after what it cancels
        title: t.reversalOf ? reversalTitle(p.recentTransactions.find((o) => o.id === t.reversalOf)) : title,
        detail: `${shortDate(t.tradeDate)} · ${what}${status}`,
        amount,
        tx: t,
        cancelled,
        reversible: !cancelled && t.kind !== 'value_update' && !p.closedAt,
      };
    });
  });

  /* ───────── one operation: details and "Annulla operazione" ───────── */
  protected readonly picked = signal<PositionEvent | null>(null);
  protected readonly txOpen = signal(false);
  protected readonly txError = signal<string | null>(null);

  /** Rows of the operation sheet: what was recorded, by whom and how. */
  protected readonly pickedRows = computed<PositionMetric[]>(() => {
    const e = this.picked();
    const p = this.position();
    if (!e || !p) return [];
    const t = e.tx;
    const rows: PositionMetric[] = [{ label: 'Data', value: shortDate(t.tradeDate) }];
    if (t.quantity !== null && p.kind === 'security') rows.push({ label: 'Quantità', value: formatQty(t.quantity) });
    if (t.unitPrice !== null) rows.push({ label: 'Prezzo', value: unitPriceText(t.unitPrice, p) });
    rows.push({ label: 'Importo', value: e.amount === null ? '—' : formatEuro(e.amount, { decimals: 2 }) });
    if (t.fees) rows.push({ label: 'Commissioni', value: formatEuro(t.fees, { decimals: 2 }) });
    if (t.taxes) rows.push({ label: 'Tasse', value: formatEuro(t.taxes, { decimals: 2 }) });
    rows.push({ label: 'Inserito', value: SOURCE_LABEL[t.source] ?? t.source });
    if (t.note) rows.push({ label: 'Nota', value: t.note });
    return rows;
  });

  protected openTx(e: PositionEvent): void {
    this.picked.set(e);
    this.txError.set(null);
    this.txOpen.set(true);
  }

  /**
   * Cancels the operation with an opposite entry dated today (both stay in the history). The sheet is the
   * confirmation: it says what happens before the button is pressed.
   */
  protected async reverse(): Promise<void> {
    const e = this.picked();
    if (!e?.reversible || this.busy()) return;
    this.busy.set(true);
    this.txError.set(null);
    try {
      await this.positions.reverseTransaction(e.id);
      this.txOpen.set(false);
      this.reload();
      this.snackbar.show(`Operazione annullata · ${e.title.toLowerCase()} del ${shortDate(e.tx.tradeDate)}`);
    } catch (err) {
      this.txError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly newPurchaseQuery = computed(() => {
    const p = this.position();
    return p?.instrument ? { instrument: p.instrument.id, ...(p.platform ? { platform: p.platform.id } : {}) } : {};
  });

  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);

  private reload(): void {
    this.detailRes.reload();
    this.txRes.reload();
  }

  private async run(action: () => Promise<unknown>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /* ───────── category ───────── */
  private readonly categories = this.categoriesStore.categories;
  protected readonly categoryItems = computed<MenuItem<string>[]>(() => [
    ...this.categories().map((c) => ({ value: c.id, label: c.label })),
    { value: NEW_CATEGORY, label: 'Nuova categoria…', icon: 'add' },
  ]);
  private readonly category = computed(() => {
    const p = this.position();
    return p ? (this.categories().find((c) => c.id === p.categoryId) ?? p.category) : null;
  });
  protected readonly categoryLabel = computed(() => this.category()?.label ?? 'Nessuna categoria');
  protected readonly categoryCss = computed(() => categoryColor(this.category()?.color));
  protected readonly newCategoryOpen = signal(false);

  /** Moves the position to another category (a new one from the inline sheet included). */
  protected async setCategory(id: string): Promise<void> {
    if (id === NEW_CATEGORY) {
      this.newCategoryOpen.set(true);
      return;
    }
    const p = this.position();
    if (!p || id === p.categoryId) return;
    if (await this.run(() => this.positions.updateHolding(p.id, { categoryId: id }))) this.reload();
  }

  /* ───────── more menu ───────── */
  protected readonly menuItems = computed<MenuItem<string>[]>(() => [
    ...(this.canWrite() ? [{ value: 'move', label: "Sposta su un'altra piattaforma", icon: 'swap_horiz' }] : []),
    { value: 'export', label: 'Esporta storico', icon: 'download' },
    ...(this.canWrite() ? [{ value: 'delete', label: 'Elimina posizione', icon: 'delete', danger: true }] : []),
  ]);

  /** The "more" button also anchors the "Sposta su" menu. */
  protected readonly moreButton = viewChild('more', { read: ElementRef<HTMLElement> });

  /** Standard and custom platforms, "Nessuna piattaforma" and "Aggiungi piattaforma…". */
  protected readonly platformItems = computed<MenuItem<string>[]>(() => [
    ...this.positions.platforms().map((p) => ({
      value: p.id,
      label: p.name,
      meta: p.custom ? 'Aggiunta da te' : (KIND_LABEL[p.kind] ?? ''),
    })),
    { value: NO_PLATFORM.id, label: 'Nessuna piattaforma', meta: 'A casa, in cassaforte, altrove' },
    ...(this.positions.canManagePlatforms() ? [{ value: NEW_PLATFORM, label: 'Aggiungi piattaforma…', icon: 'add' }] : []),
  ]);
  protected readonly platformLabel = computed(() => this.position()?.platform?.name ?? 'Nessuna piattaforma');
  protected readonly platformMark = computed(() => {
    const p = this.position()?.platform;
    return p ? platformMark(p) : platformMark(NO_PLATFORM);
  });
  protected readonly newPlatformOpen = signal(false);

  protected onMenu(action: string, moveMenu: Menu): void {
    if (action === 'move') moveMenu.open.set(true);
    else if (action === 'export') this.exportHistory();
    else if (action === 'delete') this.deleteOpen.set(true);
  }

  /** Moves the position to another platform (or none, or one just added). */
  protected async move(platformId: string): Promise<void> {
    if (platformId === NEW_PLATFORM) {
      this.newPlatformOpen.set(true);
      return;
    }
    const p = this.position();
    const target = platformId === NO_PLATFORM.id ? null : platformId;
    if (!p || target === (p.platform?.id ?? null)) return;
    if (await this.run(() => this.positions.updateHolding(p.id, { platformId: target }))) this.reload();
  }

  /** Downloads the transactions as a CSV file. */
  private exportHistory(): void {
    const p = this.position();
    if (!p) return;
    const header = ['data', 'tipo', 'quantita', 'prezzo', 'importo', 'commissioni', 'tasse', 'nota'];
    const rows = this.transactions().map((t) =>
      [t.tradeDate, t.kind, t.quantity ?? '', t.unitPrice ?? '', t.amount, t.fees, t.taxes, t.note ?? ''].map((v) =>
        /[";\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v),
      ),
    );
    const csv = [header, ...rows].map((r) => r.join(';')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-storico.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /* ───────── delete (close) ───────── */
  protected readonly deleteOpen = signal(false);

  protected async confirmDelete(): Promise<void> {
    const p = this.position();
    if (!p) return;
    const ok = await this.run(() => this.positions.closeHolding(p.id));
    this.deleteOpen.set(false);
    if (ok) this.nav.finish('/positions');
  }

  /* ───────── "Aggiorna valore" / "Modifica" sheet ───────── */
  protected readonly sheetOpen = signal(false);
  protected readonly editLabel = computed(() => {
    const kind = this.position()?.kind;
    return kind === 'security' ? 'Modifica' : kind === 'manual' ? 'Aggiorna valore' : 'Aggiorna saldo';
  });
  protected readonly draft = signal('');
  protected readonly draftName = signal('');
  protected readonly draftLocation = signal('');
  protected readonly draftValue = computed(() => parseItNumber(this.draft()));
  protected readonly draftError = computed(() =>
    this.draft() && !(this.draftValue() >= 0) ? 'Inserisci un importo valido' : null,
  );
  protected readonly draftValid = computed(() =>
    this.isSecurity() ? !!this.draftName().trim() : this.draftValue() >= 0,
  );

  protected openUpdate(): void {
    const p = this.position();
    if (!p) return;
    this.draft.set(toFieldText(this.value()));
    this.draftName.set(p.name);
    this.draftLocation.set(p.location);
    this.sheetOpen.set(true);
  }

  protected async saveUpdate(): Promise<void> {
    const p = this.position();
    if (!p || !this.draftValid()) return;
    const body = this.isSecurity()
      ? { name: this.draftName().trim(), location: this.draftLocation().trim() }
      : p.kind === 'manual'
        ? { manualValue: this.draftValue() }
        : { balance: this.draftValue() };
    const ok = await this.run(() => this.positions.updateHolding(p.id, body));
    this.sheetOpen.set(false);
    if (ok) this.reload();
  }

  /* ───────── "Nuovo movimento" sheet (cash, deposit, manual) ───────── */
  protected readonly movementOpen = signal(false);
  protected readonly movementKind = signal<'deposit' | 'withdrawal'>('deposit');
  protected readonly movementOptions: ButtonGroupOption<'deposit' | 'withdrawal'>[] = [
    { value: 'deposit', label: 'Entrata' },
    { value: 'withdrawal', label: 'Uscita' },
  ];
  protected readonly movementText = signal('');
  protected readonly movementAmount = computed(() => parseItNumber(this.movementText()));
  protected readonly movementError = computed(() =>
    this.movementText() && !(this.movementAmount() > 0) ? 'Inserisci un importo valido' : null,
  );

  protected openMovement(): void {
    this.movementText.set('');
    this.movementKind.set('deposit');
    this.movementOpen.set(true);
  }

  protected async saveMovement(): Promise<void> {
    const p = this.position();
    if (!p || !(this.movementAmount() > 0)) return;
    const ok = await this.run(() =>
      this.positions.createTransaction({ holdingId: p.id, kind: this.movementKind(), amount: this.movementAmount() }),
    );
    this.movementOpen.set(false);
    if (ok) this.reload();
  }
}
