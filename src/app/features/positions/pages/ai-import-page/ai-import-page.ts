import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { CategoriesStore } from '../../../../core/data/categories-store';
import { HoldingDto } from '../../../../core/data/portfolio.models';
import { ProgressRing } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { CategorySheet } from '../../../../shared/ui/category-sheet/category-sheet';
import { Checkbox } from '../../../../shared/ui/checkbox/checkbox';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { CONFIDENCE_THRESHOLD, SAMPLE_FILE, SAMPLE_ROWS, SampleRow } from '../../data/ai-import.fallback';
import { isoDay, shortDate } from '../../data/dates';
import { formatQty } from '../../data/holdings';
import { parseItNumber, toFieldText } from '../../data/parse-number';
import { platformMark } from '../../data/platforms';
import { PositionsApi } from '../../data/positions-api';
import { CsvRowRaw, ImportDto, ImportRowInput, TxKind } from '../../data/positions.dto';

interface ReviewRow {
  id: string;
  name: string;
  unit: string;
  /** Quantity read from the screenshot or the file. */
  quantity: number;
  /** Quantity currently stored for the position. */
  previousQuantity: number;
  /** Value read from the screenshot, or the amount of the CSV operation. */
  value: number;
  /** Value currently stored for the position. */
  previousValue: number;
  /** Effect on the platform total once saved. */
  change: number;
  /** Recognition confidence 0–100. */
  confidence: number;
  /** The quantity must be checked by hand before the row can be saved. */
  review: boolean;
  /** Why the row can't be saved at all (not in the catalog, already imported); `null` when it can. */
  blocked: string | null;
  /** Matching open position on the platform. */
  holdingId: string | null;
  included: boolean;
  /** Quantity confirmed by hand. */
  corrected: boolean;
  /** CSV only: operation and date, e.g. "Acquisto · 3 nov". */
  operation?: string;
  /** CSV only: 1-based line in the file. */
  line?: number;
}

const EPSILON = 1e-9;
/** Largest file `POST /imports/csv` accepts. */
const MAX_CSV_BYTES = 2 * 1024 * 1024;

const TX_LABEL: Partial<Record<TxKind, string>> = {
  buy: 'Acquisto',
  pac: 'PAC',
  sell: 'Vendita',
  gift: 'Regalo',
  deposit: 'Versamento',
  withdrawal: 'Prelievo',
  dividend: 'Dividendo',
  interest: 'Cedola',
  fee: 'Commissioni',
  tax: 'Imposta',
};
/** Operations that need a quantity (a security changes size). */
const TRADES: readonly TxKind[] = ['buy', 'pac', 'sell', 'gift'];
/** Menu value of "Nuova categoria…". */
const NEW_CATEGORY = '__new__';

/** Sign of an operation on the platform total. */
const SIGN: Partial<Record<TxKind, number>> = { buy: 1, pac: 1, gift: 1, deposit: 1, sell: -1, withdrawal: -1, fee: -1, tax: -1 };

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function toRow(s: SampleRow, holding: HoldingDto | undefined): ReviewRow {
  const previousQuantity = holding?.quantity ?? 0;
  const quantity = holding ? previousQuantity + s.delta : s.quantity;
  const price = holding?.price ?? holding?.avgPrice ?? s.price;
  const value = round2(quantity * price);
  const previousValue = holding?.value ?? 0;
  return {
    id: s.ticker,
    name: holding?.name ?? s.name,
    unit: s.ticker,
    quantity,
    previousQuantity,
    value,
    previousValue,
    change: value - previousValue,
    confidence: s.confidence,
    review: s.confidence < CONFIDENCE_THRESHOLD,
    blocked: null,
    holdingId: holding?.id ?? null,
    included: s.confidence >= CONFIDENCE_THRESHOLD,
    corrected: false,
  };
}

function csvRow(row: ImportDto['rows'][number], holdings: HoldingDto[]): ReviewRow {
  const p = row.parsed;
  const raw = (row.raw ?? {}) as Partial<CsvRowRaw>;
  const kind = p.kind ?? 'buy';
  const holding = p.instrumentId ? holdings.find((h) => h.instrument?.id === p.instrumentId) : undefined;
  const quantity = p.quantity ?? 0;
  const value = round2(p.amount ?? quantity * (p.unitPrice ?? 0));
  const blocked =
    raw.matchedBy === 'none' || !p.instrumentId ? 'non nel catalogo' : raw.duplicate ? 'già importata' : null;
  // The server asks for a quantity on rows under its threshold; trades read without one need it too.
  const review = !blocked && (row.needsReview || (TRADES.includes(kind) && !(quantity > 0)));
  const operation = [TX_LABEL[kind] ?? kind, p.tradeDate ? shortDate(p.tradeDate) : null].filter(Boolean).join(' · ');
  return {
    id: row.id,
    name: p.name ?? holding?.name ?? `Riga ${raw.line ?? ''}`.trim(),
    unit: holding?.instrument?.ticker ?? 'quote',
    quantity,
    previousQuantity: 0,
    value,
    previousValue: 0,
    change: (SIGN[kind] ?? 0) * value,
    confidence: Math.round(row.confidence * 100),
    review,
    blocked,
    holdingId: holding?.id ?? null,
    included: !blocked && !review,
    corrected: false,
    operation,
    line: raw.line,
  };
}

/**
 * 3.7 Importa — review what was read before saving it. A CSV export is parsed by the server
 * (`POST /imports/csv`) and confirmed row by row; screenshots still use the local sample reader (see
 * `ai-import.fallback.ts`).
 */
@Component({
  selector: 'mu-ai-import-page',
  imports: [
    TopAppBar,
    Page,
    Card,
    Badge,
    Icon,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    ProgressRing,
    Checkbox,
    IconButton,
    Callout,
    PlatformAvatar,
    BottomActions,
    Button,
    BottomSheet,
    TextField,
    Menu,
    CategorySheet,
  ],
  templateUrl: './ai-import-page.html',
  styleUrl: './ai-import-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiImportPage {
  private readonly nav = inject(NavigationHistory);
  private readonly positions = inject(PositionsApi);
  private readonly categories = inject(CategoriesStore);

  /** `?platform=<id>`: the platform a CSV is imported to (from 3.1 Collegamenti). */
  readonly platformId = input<string | undefined>(undefined, { alias: 'platform' });

  protected readonly threshold = CONFIDENCE_THRESHOLD;
  protected readonly canWrite = this.positions.canWrite;

  /** The pending CSV import under review; `null` while showing the screenshot reader. */
  protected readonly csv = signal<ImportDto | null>(null);
  protected readonly isCsv = computed(() => this.csv() !== null);
  protected readonly title = computed(() => (this.isCsv() ? 'Importa da CSV' : 'Importa da screenshot'));
  protected readonly fileName = computed(() => this.csv()?.fileName ?? SAMPLE_FILE.name);

  protected readonly platform = computed(() => {
    const platforms = this.positions.platforms();
    if (!this.isCsv()) return platforms.find((p) => p.slug === SAMPLE_FILE.platformSlug) ?? null;
    const id = this.csv()?.platformId;
    return id ? (platforms.find((p) => p.id === id) ?? null) : null;
  });
  protected readonly platformName = computed(
    () => this.platform()?.name ?? (this.isCsv() ? 'Senza piattaforma' : 'Kraken'),
  );
  protected readonly mark = computed(() => {
    const fallback = this.isCsv()
      ? { slug: 'csv', initials: '?', color: 'primary' }
      : { slug: SAMPLE_FILE.platformSlug, initials: 'K', color: 'tertiary' };
    return platformMark(this.platform() ?? fallback, true);
  });

  /** Open positions on the platform the rows go to (positions without a platform for a CSV without one). */
  private readonly platformHoldings = computed(() => {
    const id = this.platform()?.id ?? null;
    if (!id && !this.isCsv()) return [];
    return this.positions.holdings().filter((h) => !h.closedAt && (h.platform?.id ?? null) === id);
  });

  protected readonly rows = linkedSignal<ReviewRow[]>(() => this.readRows());

  private readRows(): ReviewRow[] {
    const held = this.platformHoldings();
    const batch = this.csv();
    if (batch) return batch.rows.map((r) => csvRow(r, held));
    return SAMPLE_ROWS.map((s) => toRow(s, held.find((h) => h.instrument?.ticker === s.ticker)));
  }

  protected readonly badge = computed(() => {
    const n = this.rows().length;
    return this.isCsv() ? `${this.platformName()} · ${n} ${n === 1 ? 'operazione' : 'operazioni'}` : `${this.platformName()} · ${n} asset`;
  });

  /** What the server understood of the file. */
  protected readonly csvInfo = computed(() => {
    const d = this.csv()?.csv;
    if (!d) return null;
    const columns = Object.keys(d.columns).length;
    return `${columns} colonne riconosciute · separatore «${d.delimiter}» · decimali con ${d.decimalComma ? 'la virgola' : 'il punto'}`;
  });

  protected readonly needsCheck = computed(() => this.rows().filter((r) => this.isLow(r)));
  protected readonly blocked = computed(() => this.rows().filter((r) => r.blocked));

  protected isLow(r: ReviewRow): boolean {
    return r.review && !r.corrected && !r.blocked;
  }

  protected readonly selectedCount = computed(() => this.rows().filter((r) => r.included).length);

  /* ───────── category of the positions the screenshot creates ───────── */

  /** Screenshot rows that open a new position (a CSV import cannot choose it: the server uses the instrument's). */
  protected readonly newPositions = computed(() =>
    this.isCsv() ? 0 : this.rows().filter((r) => r.included && !r.holdingId && !r.blocked).length,
  );
  /** `''` = the instrument's default category. */
  protected readonly newCategoryId = signal('');
  protected readonly newCategoryItems = computed<MenuItem<string>[]>(() => [
    { value: '', label: 'Automatica', meta: 'Quella dello strumento' },
    ...this.categories.categories().map((c) => ({ value: c.id, label: c.label })),
    { value: NEW_CATEGORY, label: 'Nuova categoria…', icon: 'add' },
  ]);
  protected readonly newCategoryLabel = computed(
    () => this.categories.categories().find((c) => c.id === this.newCategoryId())?.label ?? 'Automatica, dallo strumento',
  );
  protected readonly categorySheetOpen = signal(false);

  protected pickNewCategory(value: string): void {
    if (value === NEW_CATEGORY) this.categorySheetOpen.set(true);
    else this.newCategoryId.set(value);
  }

  protected readonly saveLabel = computed(() => {
    const n = this.selectedCount();
    if (this.isCsv()) return n === 1 ? 'Salva 1 operazione' : `Salva ${n} operazioni`;
    return n === 1 ? 'Salva 1 posizione' : `Salva ${n} posizioni`;
  });

  /** Platform total before the import. */
  protected readonly previousTotal = computed(() => round2(this.platformHoldings().reduce((t, h) => t + h.value, 0)));
  /** Platform total once the selected rows are saved (estimate). */
  protected readonly newTotal = computed(() =>
    this.rows().reduce((t, r) => (r.included ? t + r.change : t), this.previousTotal()),
  );
  protected readonly totalChange = computed(
    () => `${formatEuro(this.previousTotal(), { decimals: 2 })} → ${formatEuro(this.newTotal(), { decimals: 2 })}`,
  );
  protected readonly totalDelta = computed(() => this.newTotal() - this.previousTotal());
  protected readonly totalDeltaText = computed(() => formatEuro(this.totalDelta(), { decimals: 2, signed: true }));

  /** Last data refresh of the platform's connection. */
  protected readonly lastUpdate = computed(() => {
    const id = this.platform()?.id;
    const at = this.positions.connections().find((c) => c.platformId === id && c.lastSyncAt)?.lastSyncAt;
    return at ? shortDate(at) : 'mai';
  });

  protected readonly warningText = computed(() => {
    const names = this.needsCheck().map((r) => r.name);
    const subject = names.length === 1 ? `${names[0]} non è chiaro` : `${names.join(' e ')} non sono chiari`;
    return `${subject} ${this.isCsv() ? 'nel file' : 'nello screenshot'}: tocca la riga per correggere la quantità.`;
  });

  protected readonly blockedText = computed(() => {
    const n = this.blocked().length;
    return n === 1
      ? '1 riga non verrà salvata: lo strumento non è nel catalogo o l’operazione è già stata importata.'
      : `${n} righe non verranno salvate: lo strumento non è nel catalogo o l’operazione è già stata importata.`;
  });

  protected rowCaption(r: ReviewRow): string {
    const qty = `${formatQty(r.quantity)} ${r.unit}`;
    if (r.operation !== undefined) {
      const what = r.quantity > 0 ? `${r.operation} · ${qty}` : r.operation;
      if (r.blocked) return `${what} · ${r.blocked}`;
      if (this.isLow(r)) return r.quantity > 0 ? `${what}? · da controllare` : `${what} · quantità mancante`;
      if (r.corrected) return `${what} · corretto a mano`;
      return what;
    }
    if (this.isLow(r)) return `${qty}? · poco leggibile`;
    if (r.corrected) return `${qty} · corretto a mano`;
    if (!r.holdingId) return `${qty} · nuova posizione`;
    const diff = r.quantity - r.previousQuantity;
    if (Math.abs(diff) < EPSILON) return `${qty} · invariato`;
    return `${qty} · ${diff > 0 ? '+' : '−'}${formatQty(Math.abs(diff))} ${r.unit}`;
  }

  protected rowValue(r: ReviewRow): string {
    return formatEuro(r.value, { decimals: 2 });
  }

  protected toggle(id: string, included: boolean): void {
    this.rows.update((rows) => rows.map((r) => (r.id === id ? { ...r, included } : r)));
  }

  /* ───────── correction sheet ───────── */
  protected readonly editing = signal<ReviewRow | null>(null);
  protected readonly sheetOpen = signal(false);
  protected readonly draft = signal('');
  protected readonly draftQty = computed(() => parseItNumber(this.draft()));
  protected readonly draftError = computed(() => (this.draft() && !(this.draftQty() > 0) ? 'Quantità non valida' : null));
  protected readonly draftValue = computed(() => {
    const r = this.editing();
    if (!r || !(this.draftQty() > 0)) return 0;
    return r.quantity > 0 ? (r.value / r.quantity) * this.draftQty() : r.value;
  });
  protected readonly draftValueText = computed(() => formatEuro(this.draftValue(), { decimals: 2 }));
  protected readonly sheetText = computed(() => {
    const r = this.editing();
    if (this.isCsv()) {
      const where = r?.line ? ` alla riga ${r.line}` : '';
      return `Nel file la quantità${where} non è chiara. Controlla l'export di ${this.platformName()} e scrivila qui.`;
    }
    return `Nello screenshot la quantità non si legge bene. Controlla sull'app di ${this.platformName()} e scrivila qui.`;
  });

  protected edit(r: ReviewRow): void {
    this.editing.set(r);
    const decimals = (formatQty(r.quantity).split(',')[1] ?? '').length;
    this.draft.set(r.quantity > 0 ? toFieldText(r.quantity, Math.max(1, decimals)) : '');
    this.sheetOpen.set(true);
  }

  protected confirmEdit(): void {
    const r = this.editing();
    const qty = this.draftQty();
    if (!r || !(qty > 0)) return;
    // A CSV amount is what was paid: a corrected quantity keeps it when no price was read.
    const value = round2(this.draftValue());
    const change = r.operation !== undefined ? Math.sign(r.change) * value : value - r.previousValue;
    this.rows.update((rows) =>
      rows.map((x) => (x.id === r.id ? { ...x, quantity: qty, value, change, corrected: true, included: true } : x)),
    );
    this.sheetOpen.set(false);
  }

  /* ───────── CSV file ───────── */
  protected readonly reading = signal(false);
  /** Set once the CSV import is confirmed, so leaving the page doesn't discard it. */
  private confirmed = false;

  constructor() {
    // Leaving without saving discards the pending CSV import (nothing was recorded).
    inject(DestroyRef).onDestroy(() => this.discardCsv());
  }

  private discardCsv(): void {
    const batch = this.csv();
    if (batch && !this.confirmed) void this.positions.rejectImport(batch.id).catch(() => undefined);
  }

  protected async openCsv(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.reading()) return;
    this.error.set(null);
    if (file.size > MAX_CSV_BYTES) {
      this.error.set('Il file supera i 2 MB: esporta un periodo più breve.');
      return;
    }
    this.reading.set(true);
    try {
      const content = await file.text();
      const batch = await this.positions.createCsvImport({
        fileName: file.name.slice(0, 200),
        platformId: this.platformId() || undefined,
        content,
      });
      this.discardCsv();
      this.confirmed = false;
      this.csv.set(batch);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.reading.set(false);
    }
  }

  /* ───────── actions ───────── */
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async save(): Promise<void> {
    if (this.selectedCount() === 0 || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const batch = this.csv();
      if (batch) {
        await this.confirmCsv(batch);
      } else {
        const changed = this.rows().filter((r) => r.included && Math.abs(r.quantity - r.previousQuantity) > EPSILON);
        if (changed.length) await this.submit(changed);
      }
      this.nav.finish('/positions');
    } catch (err) {
      this.error.set(err instanceof ApiError ? errorMessage(err) : (err as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  /** Saves the selected CSV rows (the others are rejected); checked rows carry the quantity confirmed by hand. */
  private async confirmCsv(batch: ImportDto): Promise<void> {
    const selected = this.rows().filter((r) => r.included && !r.blocked);
    await this.positions.confirmImport(
      batch.id,
      selected.map((r) => (r.review || r.corrected ? { id: r.id, quantity: r.quantity } : { id: r.id })),
    );
    this.confirmed = true;
  }

  /**
   * Screenshot fallback: sends the selected changes as an import (one buy/sell per changed quantity) and confirms
   * it at once: the review happened on this screen. Unchanged rows need no entry.
   */
  private async submit(changed: ReviewRow[]): Promise<void> {
    const today = isoDay(new Date());
    const rows: ImportRowInput[] = [];
    for (const r of changed) {
      const delta = r.quantity - r.previousQuantity;
      const qty = Math.abs(delta);
      const price = r.quantity > 0 ? r.value / r.quantity : 0;
      const categoryId = this.newCategoryId() || undefined;
      const target: ImportRowInput['parsed'] = r.holdingId
        ? { holdingId: r.holdingId }
        : { instrumentId: (await this.positions.findByTicker(r.unit))?.id, name: r.name, categoryId };
      if (!target.holdingId && !target.instrumentId) throw new Error(`${r.name} non è nel catalogo strumenti.`);
      rows.push({
        raw: { text: `${formatQty(r.quantity)} ${r.unit}`, value: r.value },
        parsed: {
          ...target,
          kind: delta > 0 ? 'buy' : 'sell',
          tradeDate: today,
          quantity: qty,
          unitPrice: Math.round(price * 10_000) / 10_000,
          amount: Math.round(qty * price * 100) / 100,
        },
        confidence: r.confidence / 100,
      });
    }
    const batch = await this.positions.createImport({
      fileName: SAMPLE_FILE.name,
      source: 'screenshot_ai',
      platformId: this.platform()?.id,
      rows,
    });
    // rows come back in the order they were sent; low-confidence ones are confirmed with the checked quantity
    await this.positions.confirmImport(
      batch.id,
      batch.rows.map((row, i) => (row.needsReview ? { id: row.id, quantity: rows[i].parsed.quantity } : { id: row.id })),
    );
  }

  /** Fallback reader: any new screenshot is "read" again from scratch with the sample rows. */
  protected anotherScreenshot(input: HTMLInputElement): void {
    if (input.files?.length) {
      this.discardCsv();
      this.csv.set(null);
      this.rows.set(this.readRows());
      input.value = '';
    }
  }
}
