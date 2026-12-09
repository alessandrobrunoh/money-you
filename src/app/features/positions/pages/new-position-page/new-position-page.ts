import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { api } from '../../../../core/api/api-client';
import { errorMessage } from '../../../../core/api/api-error';
import { CategoriesStore, CategoryDto } from '../../../../core/data/categories-store';
import { HoldingDto } from '../../../../core/data/portfolio.models';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { formatEuro, formatPercent } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { CategorySheet } from '../../../../shared/ui/category-sheet/category-sheet';
import { KeyValue } from '../../../../shared/ui/key-value/key-value';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { StepIndicator } from '../../../../shared/ui/step-indicator/step-indicator';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { PlatformSheet } from '../../components/platform-sheet/platform-sheet';
import { isoDay } from '../../data/dates';
import { HOLDING_KINDS, MANUAL_HOLDING_KINDS, ManualHoldingKind } from '../../data/holdings';
import { TYPE_LABELS, instrumentInitials, instrumentNote, instrumentType } from '../../data/instruments';
import { parseItNumber, toFieldText } from '../../data/parse-number';
import {
  LOSS_CARRY_FORWARD_YEARS,
  STAMP_DUTY_PCT,
  capitalGainsRatePct,
  daysBetween,
  realizedGain,
  stampDutyProRata,
  taxOnGain,
  taxRegime,
} from '../../data/tax-rules';
import { KIND_LABEL, METHOD_LABEL, NO_PLATFORM, PlatformMark, platformMark } from '../../data/platforms';
import { PositionsApi } from '../../data/positions-api';
import { InstrumentDto, PlatformDto, PlatformKindDto } from '../../data/positions.dto';

type Operation = 'buy' | 'sell' | 'pac' | 'gift';
/** Positions without a catalogue instrument ("aggiungila a mano"). */
type ManualKind = ManualHoldingKind;

interface Venue {
  id: string;
  name: string;
  detail: string;
  mark: PlatformMark;
  kind: PlatformDto['kind'] | null;
  connectionId: string | null;
}

/** "Nessuna piattaforma": a position kept at home or anywhere else. */
const NO_VENUE: Venue = {
  id: NO_PLATFORM.id,
  name: 'Nessuna piattaforma',
  detail: 'A casa, in cassaforte, altrove',
  mark: platformMark(NO_PLATFORM),
  kind: null,
  connectionId: null,
};

/** Italian financial transaction tax on Italian shares (not modelled by the backend's `domain/tax.rs`). */
const TOBIN_TAX = 0.001;

/** Snackbar after recording on a position you already hold. */
const OPERATION_DONE: Record<Operation, string> = {
  buy: 'Acquisto registrato',
  sell: 'Vendita registrata',
  pac: 'Rata PAC registrata',
  gift: 'Regalo registrato',
};
/** Snackbar once "Annulla" has reversed it. */
const OPERATION_UNDONE: Record<Operation, string> = {
  buy: 'Acquisto annullato',
  sell: 'Vendita annullata',
  pac: 'Rata PAC annullata',
  gift: 'Regalo annullato',
};
/** Title of the form on a position you already hold. */
const OPERATION_TITLE: Record<Operation, string> = { buy: 'Nuovo acquisto', sell: 'Vendita', pac: 'Rata PAC', gift: 'Regalo' };

/** Menu value of "Nuova categoria…". */
const NEW_CATEGORY = '__new__';
/** Menu value of "Aggiungi piattaforma…". */
const NEW_PLATFORM = '__new_platform__';

/** 3.6 Nuova posizione — last step: operation details and the computed cost of the trade. */
@Component({
  selector: 'mu-new-position-page',
  imports: [
    TopAppBar,
    Page,
    StepIndicator,
    Card,
    Media,
    Avatar,
    Callout,
    List,
    ListItem,
    ListIcon,
    Menu,
    PlatformAvatar,
    ButtonGroup,
    TextField,
    SectionHeader,
    KeyValue,
    BottomActions,
    Button,
    ActionHint,
    CategorySheet,
    PlatformSheet,
    RadioGroup,
    RadioCard,
  ],
  templateUrl: './new-position-page.html',
  styleUrl: './new-position-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewPositionPage {
  private readonly nav = inject(NavigationHistory);
  private readonly positions = inject(PositionsApi);
  private readonly store = inject(PortfolioStore);
  private readonly categoriesStore = inject(CategoriesStore);
  private readonly snackbar = inject(Snackbar);

  /** Query param `?instrument=<uuid>` from 3.5 / 3.4; without it the position is added by hand. */
  readonly instrumentId = input<string | undefined>(undefined, { alias: 'instrument' });
  /** Query param `?platform=<uuid>` from 3.4: the platform of the position being topped up. */
  readonly platformId = input<string | undefined>(undefined, { alias: 'platform' });
  /** Query param `?kind=cash|deposit|manual` from the "Aggiungi" chooser: what is added by hand. */
  readonly kindParam = input<string | undefined>(undefined, { alias: 'kind' });

  private readonly instrumentRes = httpResource<InstrumentDto>(() => {
    const id = this.instrumentId();
    return id ? api(`/instruments/${id}`) : undefined;
  });

  protected readonly instrument = computed(() => (this.instrumentRes.hasValue() ? this.instrumentRes.value() : null));
  protected readonly manual = computed(() => !this.instrumentId());
  protected readonly notFound = computed(() => !!this.instrumentRes.error());
  protected readonly canWrite = this.positions.canWrite;

  protected readonly caption = computed(() => {
    const i = this.instrument();
    if (!i) return '';
    const policy = i.distribution ? (i.distribution === 'acc' ? 'Acc' : 'Dist') : null;
    return [TYPE_LABELS[instrumentType(i.kind)], i.isin ?? i.ticker, policy, i.currency].filter(Boolean).join(' · ');
  });
  protected readonly initials = computed(() => {
    const i = this.instrument();
    return i ? instrumentInitials(i) : '';
  });
  protected readonly aiNote = computed(() => {
    const i = this.instrument();
    return i ? instrumentNote(i) : '';
  });

  /* ───────── venue ───────── */

  /**
   * Connected platforms first, then the platforms already holding positions, then the ones you added, then the rest
   * of the catalogue.
   */
  protected readonly venues = computed<Venue[]>(() => {
    const connections = new Map(this.positions.activeConnections().map((c) => [c.platformId, c]));
    const held = new Set(this.store.holdings().map((h) => h.platform?.id));
    const rank = (p: PlatformDto) => (connections.has(p.id) ? 0 : held.has(p.id) ? 1 : p.custom ? 2 : 3);
    const list = [...this.positions.platforms()]
      .sort((a, b) => rank(a) - rank(b))
      .map((p) => {
        const c = connections.get(p.id);
        const kind = KIND_LABEL[p.kind] ?? KIND_LABEL.other;
        return {
          id: p.id,
          name: p.name,
          detail: c ? `${kind} · ${METHOD_LABEL[c.method]}` : p.custom ? `${kind} · aggiunta da te` : kind,
          mark: platformMark(p, !!c),
          kind: p.kind,
          connectionId: c?.id ?? null,
        };
      });
    return this.manual() ? [...list, NO_VENUE] : list;
  });

  /** Set once the user picks a platform: later reloads of the list keep it. */
  private readonly venuePicked = signal(false);

  protected readonly venueId = linkedSignal<Venue[], string>({
    source: this.venues,
    computation: (venues, previous) =>
      previous && this.venuePicked() && venues.some((v) => v.id === previous.value)
        ? previous.value
        : this.defaultVenue(venues),
  });

  private defaultVenue(venues: Venue[]): string {
    const wanted = this.platformId();
    if (wanted && venues.some((v) => v.id === wanted)) return wanted;
    // An account, a deposit or a house is not "on" any platform unless the user says so: never guess one.
    if (this.manual()) return NO_VENUE.id;
    const i = this.instrument();
    const owned = i && this.store.holdings().find((h) => h.instrument?.id === i.id && h.platform);
    if (owned?.platform) return owned.platform.id;
    const connected = venues.filter((v) => v.connectionId);
    const preferred: PlatformDto['kind'][] = i?.kind === 'crypto' ? ['exchange', 'wallet'] : ['broker'];
    return (
      connected.find((v) => v.kind && preferred.includes(v.kind))?.id ??
      venues.find((v) => v.kind && preferred.includes(v.kind))?.id ??
      venues[0]?.id ??
      ''
    );
  }
  protected readonly venue = computed(() => this.venues().find((v) => v.id === this.venueId()) ?? null);
  protected readonly venueItems = computed<MenuItem<string>[]>(() => [
    ...this.venues().map((v) => ({ value: v.id, label: v.name, meta: v.detail })),
    ...(this.positions.canManagePlatforms() ? [{ value: NEW_PLATFORM, label: 'Aggiungi piattaforma…', icon: 'add' }] : []),
  ]);

  protected readonly newPlatformOpen = signal(false);
  /** Type proposed for a new platform: a bank for cash and deposits, an exchange for crypto, a broker otherwise. */
  protected readonly newPlatformKind = computed<PlatformKindDto>(() =>
    this.manual() ? (this.manualKind() === 'manual' ? 'other' : 'bank') : this.instrument()?.kind === 'crypto' ? 'exchange' : 'broker',
  );

  protected pickVenue(value: string): void {
    if (value === NEW_PLATFORM) {
      this.newPlatformOpen.set(true);
      return;
    }
    this.venuePicked.set(true);
    this.venueId.set(value);
  }

  protected onPlatformCreated(p: PlatformDto): void {
    this.venuePicked.set(true);
    this.venueId.set(p.id);
  }

  /** Open position on the same instrument and platform: the operation is recorded on it. */
  protected readonly existing = computed<HoldingDto | null>(() => {
    const i = this.instrument();
    if (!i) return null;
    const venue = this.venueId();
    return (
      this.store.holdings().find((h) => h.instrument?.id === i.id && (h.platform?.id ?? NO_PLATFORM.id) === venue) ?? null
    );
  });

  /* ───────── category (only when the catalogue gives none) ───────── */

  private readonly categories = this.categoriesStore.categories;
  protected readonly categoryItems = computed<MenuItem<string>[]>(() => [
    ...this.categories().map((c) => ({ value: c.id, label: c.label })),
    { value: NEW_CATEGORY, label: 'Nuova categoria…', icon: 'add' },
  ]);

  /** The instrument's default category exists in this account: the server picks it. */
  private readonly defaultCategory = computed(() => {
    const key = this.instrument()?.defaultCategory;
    return key ? (this.categories().find((c) => c.key === key) ?? null) : null;
  });

  protected readonly needsCategory = computed(() => this.manual() || (!this.existing() && !this.defaultCategory()));

  /** Set once the user picks a category: later reloads of the list keep it. */
  private readonly categoryPicked = signal(false);

  /**
   * Proposed category: the one most used by the account's positions of the same kind (cash, deposit, manual asset or
   * this kind of instrument), else the first one.
   */
  private readonly suggestedCategory = computed(() => {
    const kind = this.manual() ? this.manualKind() : 'security';
    const instrumentKind = this.instrument()?.kind;
    const counts = new Map<string, number>();
    for (const h of this.store.holdings()) {
      if (h.kind !== kind || (kind === 'security' && h.instrument?.kind !== instrumentKind)) continue;
      counts.set(h.categoryId, (counts.get(h.categoryId) ?? 0) + 1);
    }
    const cats = this.categories();
    const best = [...counts].filter(([id]) => cats.some((c) => c.id === id)).sort((a, b) => b[1] - a[1])[0]?.[0];
    return best ?? cats[0]?.id ?? '';
  });

  protected readonly categoryId = linkedSignal<string, string>({
    source: this.suggestedCategory,
    computation: (suggested, previous) =>
      previous && this.categoryPicked() && this.categories().some((c) => c.id === previous.value) ? previous.value : suggested,
  });
  protected readonly categoryLabel = computed(
    () => this.categories().find((c) => c.id === this.categoryId())?.label ?? 'Scegli una categoria',
  );

  protected readonly newCategoryOpen = signal(false);

  protected pickCategory(value: string): void {
    if (value === NEW_CATEGORY) {
      this.newCategoryOpen.set(true);
      return;
    }
    this.categoryPicked.set(true);
    this.categoryId.set(value);
  }

  protected onCategoryCreated(c: CategoryDto): void {
    this.categoryPicked.set(true);
    this.categoryId.set(c.id);
  }

  /* ───────── operation + fields (security) ───────── */
  protected readonly operation = signal<Operation>('buy');
  protected readonly operationOptions: ButtonGroupOption<Operation>[] = [
    { value: 'buy', label: 'Acquisto' },
    { value: 'sell', label: 'Vendita' },
    { value: 'pac', label: 'PAC' },
    { value: 'gift', label: 'Regalo' },
  ];

  protected readonly quantity = signal('');
  protected readonly price = linkedSignal(() => {
    const p = this.instrument()?.quote?.price;
    return p === undefined ? '' : toFieldText(p, p < 1 ? 4 : 2);
  });
  /** `YYYY-MM-DD` from the native date picker. */
  protected readonly date = signal(isoDay(new Date()));
  protected readonly today = isoDay(new Date());
  protected readonly commission = signal('');

  private readonly qty = computed(() => parseItNumber(this.quantity()));
  private readonly unitPrice = computed(() => parseItNumber(this.price()));
  private readonly fee = computed(() => {
    const v = parseItNumber(this.commission());
    return Number.isNaN(v) ? 0 : v;
  });
  private readonly tradeDate = computed(() => (/^\d{4}-\d{2}-\d{2}$/.test(this.date()) ? this.date() : null));

  protected readonly qtyError = computed(() => {
    if (this.quantity() && !(this.qty() > 0)) return 'Quantità non valida';
    const held = this.existing()?.quantity ?? 0;
    return this.operation() === 'sell' && this.qty() > held + 1e-9 ? 'Più di quanto possiedi' : null;
  });
  protected readonly priceError = computed(() => (this.price() && !(this.unitPrice() > 0) ? 'Prezzo non valido' : null));
  protected readonly feeError = computed(() =>
    this.commission() && !(parseItNumber(this.commission()) >= 0) ? 'Importo non valido' : null,
  );
  protected readonly dateError = computed(() => {
    const day = this.tradeDate();
    if (!day) return 'Scegli una data';
    return day > isoDay(new Date()) ?'La data non può essere futura' : null;
  });

  /** Selling needs a position on that platform. */
  protected readonly sellError = computed(() =>
    this.operation() === 'sell' && !this.existing() && this.instrument()
      ? `Non hai ${this.instrument()!.name} su ${this.venue()?.name ?? 'questa piattaforma'}: non c'è niente da vendere.`
      : null,
  );

  private readonly gross = computed(() => (this.qty() > 0 && this.unitPrice() > 0 ? this.qty() * this.unitPrice() : 0));

  /* ───────── taxes (same rules as the backend, see data/tax-rules.ts) ───────── */
  private readonly regime = computed(() => taxRegime(this.instrument()?.taxRegime));
  private readonly taxDay = computed(() => this.tradeDate() ?? isoDay(new Date()));
  private readonly taxYear = computed(() => Number(this.taxDay().slice(0, 4)));

  /** Stamp duty (IC-CRIPTO for crypto) pro rata on the days held this year: to 31/12, or up to the sale. */
  protected readonly stamp = computed(() => {
    const day = this.taxDay();
    const year = this.taxYear();
    const prefix = this.regime() === 'crypto' ? 'IC-CRIPTO ' : '';
    const rate = `${prefix}${formatPercent(STAMP_DUTY_PCT, { decimals: 2 })} annuo`;
    if (this.operation() === 'sell') {
      const opened = this.existing()?.createdAt.slice(0, 10) ?? '';
      const from = opened > `${year}-01-01` ? opened : `${year}-01-01`;
      const days = Math.max(0, daysBetween(from, day));
      return { note: `${rate} · fino alla vendita`, amount: stampDutyProRata(this.gross(), days, year) };
    }
    const days = daysBetween(day, `${year}-12-31`);
    return { note: `${rate} · ${days} giorni quest'anno`, amount: stampDutyProRata(this.gross(), days, year) };
  });

  protected readonly capitalGains = computed(() => {
    const regime = this.regime();
    const year = this.taxYear();
    const pct = capitalGainsRatePct(regime, year);
    const ratePct = formatPercent(pct, { decimals: Number.isInteger(pct) ? 0 : 1 });
    const rate =
      regime === 'government_bond'
        ? `${ratePct} · titoli di Stato`
        : regime === 'crypto'
          ? `${ratePct} · regime dichiarativo`
          : `${ratePct} · regime amministrato`;
    const where = regime === 'crypto' ? 'in dichiarazione' : 'dal broker';
    const held = this.existing();
    if (this.operation() !== 'sell' || !held?.avgPrice || !(this.gross() > 0)) return { rate, value: where };
    // Estimate on this sell only: offsets against the year's other gains and losses are left to 5.4 Tasse.
    const gain = realizedGain(this.qty(), this.unitPrice(), this.fee(), held.avgPrice);
    if (gain <= 0) {
      return { rate: `${rate} · minusvalenza recuperabile in ${LOSS_CARRY_FORWARD_YEARS} anni`, value: formatEuro(0, { decimals: 2 }) };
    }
    const tax = taxOnGain(gain, regime, year);
    return { rate: `${rate} · su ${formatEuro(gain, { decimals: 2 })} di plusvalenza`, value: formatEuro(tax, { decimals: 2 }) };
  });

  protected readonly tobin = computed(() => {
    const i = this.instrument();
    if (i?.kind === 'stock' && i.isin?.startsWith('IT')) {
      return { note: '0,10% sulle azioni italiane', amount: this.operation() === 'gift' ? 0 : this.gross() * TOBIN_TAX };
    }
    const note = i?.kind === 'etf' ? 'Non applicata agli ETF' : 'Non applicata a questo strumento';
    return { note, amount: 0 };
  });

  /* ───────── manual position fields ───────── */
  protected readonly manualKind = linkedSignal<ManualKind>(() => {
    const k = this.kindParam();
    return k === 'deposit' || k === 'manual' ? k : 'cash';
  });
  /** "Conto corrente" / "Conto deposito" / "Altro bene", each with what it is and an example. */
  protected readonly manualOptions = MANUAL_HOLDING_KINDS.map((value) => ({ value, ...HOLDING_KINDS[value] }));
  protected readonly name = signal('');
  protected readonly location = signal('');
  protected readonly amountText = signal('');
  protected readonly rateText = signal('');

  private readonly amount = computed(() => parseItNumber(this.amountText()));
  private readonly rate = computed(() => parseItNumber(this.rateText()));
  protected readonly amountError = computed(() =>
    this.amountText() && !(this.amount() >= 0) ? 'Importo non valido' : null,
  );
  protected readonly rateError = computed(() =>
    this.rateText() && !(this.rate() >= 0) ? 'Tasso non valido' : null,
  );
  protected readonly amountLabel = computed(() => (this.manualKind() === 'manual' ? 'Valore attuale' : 'Saldo attuale'));
  protected readonly manualTitle = computed(
    () => this.name().trim() || { cash: 'Nuovo conto', deposit: 'Nuovo conto deposito', manual: 'Nuovo bene' }[this.manualKind()],
  );
  protected readonly manualInitials = computed(() => {
    const kind = this.manualKind();
    return kind === 'cash' ? '€' : kind === 'deposit' ? '%' : this.manualTitle().charAt(0).toUpperCase();
  });
  protected readonly manualCaption = computed(
    () =>
      `${HOLDING_KINDS[this.manualKind()].label} · EUR · ${
        { cash: 'saldo aggiornato a mano', deposit: 'saldo e tasso a mano', manual: 'valore aggiornato a mano' }[this.manualKind()]
      }`,
  );
  /** What "Dettaglio" (the holding's `location`) is for, by kind. */
  protected readonly locationHint = computed(
    () => ({ cash: 'Es. Conto principale', deposit: 'Es. Vincolato 12 mesi', manual: 'Es. Milano, cassetta di sicurezza' })[this.manualKind()],
  );
  /** Examples for the name field, by kind. */
  protected readonly namePlaceholder = computed(
    () => ({ cash: 'Es. Conto Fineco', deposit: 'Es. Conto deposito Illimity', manual: 'Es. Casa al mare' })[this.manualKind()],
  );

  /* ───────── totals ───────── */
  protected readonly totalLabel = computed(() =>
    this.manual()
      ? this.amountLabel()
      : { buy: 'Totale investito', pac: 'Totale investito', sell: 'Totale incassato', gift: 'Valore ricevuto' }[
          this.operation()
        ],
  );

  protected readonly total = computed(() => {
    if (this.manual()) return this.amount() >= 0 ? this.amount() : 0;
    const op = this.operation();
    if (op === 'gift') return this.gross();
    if (op === 'sell') return this.gross() - this.fee() - this.tobin().amount;
    return this.gross() + this.fee() + this.tobin().amount;
  });

  protected readonly totalText = computed(() => formatEuro(this.total(), { decimals: 2 }));
  protected readonly stampText = computed(() => formatEuro(this.stamp().amount, { decimals: 2 }));
  protected readonly tobinText = computed(() => formatEuro(this.tobin().amount, { decimals: 2 }));

  protected readonly valid = computed(() => {
    if (!this.canWrite() || this.dateError()) return false;
    if (this.manual()) {
      return !!this.name().trim() && this.amount() >= 0 && !this.rateError() && !!this.categoryId();
    }
    return (
      !!this.instrument() &&
      this.qty() > 0 &&
      this.unitPrice() > 0 &&
      !this.qtyError() &&
      !this.feeError() &&
      !this.sellError() &&
      (!this.needsCategory() || !!this.categoryId())
    );
  });

  /** Why "Salva" can't run yet: the first thing still missing, said in words (empty = ready). */
  protected readonly missing = computed(() => {
    if (!this.canWrite()) return 'Puoi solo consultare questo conto';
    if (this.manual()) {
      if (!this.name().trim()) return 'Dai un nome alla posizione';
      if (this.amountText() === '' || this.amountError()) return `Scrivi il ${this.amountLabel().toLowerCase()}`;
      if (this.rateError()) return this.rateError()!;
      if (!this.categoryId()) return 'Scegli una categoria';
      return this.dateError() ?? '';
    }
    if (!this.instrument()) return 'Strumento non trovato';
    if (this.sellError()) return 'Non c’è niente da vendere su questa piattaforma';
    if (!(this.qty() > 0) || this.qtyError()) return this.qtyError() ?? 'Scrivi la quantità';
    if (!(this.unitPrice() > 0)) return 'Scrivi il prezzo';
    if (this.feeError()) return 'Controlla le commissioni';
    if (this.needsCategory() && !this.categoryId()) return 'Scegli una categoria';
    return this.dateError() ?? '';
  });

  /** "Nuovo acquisto · VWCE" on a position you already hold, "Nuova posizione" otherwise. */
  protected readonly title = computed(() => {
    const held = this.existing();
    if (!held) return 'Nuova posizione';
    return `${OPERATION_TITLE[this.operation()]} · ${held.instrument?.ticker ?? held.name}`;
  });

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async save(): Promise<void> {
    if (!this.valid() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const { id, txId } = this.manual() ? { id: await this.saveManual(), txId: null } : await this.saveSecurity();
      this.nav.finish(`/positions/${id}`);
      this.confirmSaved(txId);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  /** Snackbar after saving; an operation on an open position can be undone (reversed) from it. */
  private confirmSaved(txId: string | null): void {
    const name = this.manual() ? this.name().trim() : (this.instrument()?.name ?? '');
    if (!txId) {
      this.snackbar.show(`${name} aggiunta alle posizioni`);
      return;
    }
    const what = OPERATION_DONE[this.operation()];
    this.snackbar.show(`${what} · ${name}`, {
      action: 'Annulla',
      onAction: () =>
        void this.positions
          .reverseTransaction(txId, 'Annullato subito dopo l’inserimento')
          .then(() => this.snackbar.show(OPERATION_UNDONE[this.operation()]))
          .catch((err) => this.snackbar.show(errorMessage(err))),
    });
  }

  /** Records the operation on the open position, or opens a new one. Returns the holding id (and the operation's). */
  private async saveSecurity(): Promise<{ id: string; txId: string | null }> {
    const i = this.instrument()!;
    const venue = this.venue();
    const tradeDate = this.tradeDate()!;
    const trade = { quantity: this.qty(), unitPrice: this.unitPrice(), fees: this.fee() };
    const existing = this.existing();
    if (existing) {
      const r = await this.positions.createTransaction({ holdingId: existing.id, kind: this.operation(), tradeDate, ...trade });
      return { id: existing.id, txId: r.transaction.id };
    }
    const base = {
      kind: 'security' as const,
      instrumentId: i.id,
      ...(venue && venue.id !== NO_PLATFORM.id ? { platformId: venue.id } : {}),
      ...(venue?.connectionId ? { connectionId: venue.connectionId } : {}),
      ...(this.needsCategory() ? { categoryId: this.categoryId() } : {}),
    };
    // a plain purchase without fees is the holding's opening entry
    if (this.operation() === 'buy' && trade.fees === 0) {
      const h = await this.positions.createHolding({ ...base, quantity: trade.quantity, avgPrice: trade.unitPrice, openedOn: tradeDate });
      return { id: h.id, txId: null };
    }
    const h = await this.positions.createHolding(base);
    try {
      await this.positions.createTransaction({ holdingId: h.id, kind: this.operation(), tradeDate, ...trade });
    } catch (err) {
      // do not leave an empty position behind
      await this.positions.closeHolding(h.id).catch(() => undefined);
      throw err;
    }
    return { id: h.id, txId: null };
  }

  private async saveManual(): Promise<string> {
    const kind = this.manualKind();
    const venue = this.venue();
    const h = await this.positions.createHolding({
      kind,
      name: this.name().trim(),
      categoryId: this.categoryId(),
      location: this.location().trim() || undefined,
      ...(venue && venue.id !== NO_PLATFORM.id ? { platformId: venue.id } : {}),
      ...(venue?.connectionId ? { connectionId: venue.connectionId } : {}),
      ...(kind === 'manual' ? { manualValue: this.amount() } : { balance: this.amount() }),
      ...(kind === 'deposit' && this.rate() >= 0 ? { interestRate: this.rate() } : {}),
      openedOn: this.tradeDate()!,
    });
    return h.id;
  }
}
