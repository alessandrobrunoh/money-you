import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { NavigationHistory } from '../../../../core/navigation/navigation-history';
import { errorMessage } from '../../../../core/api/api-error';
import { HoldingDto } from '../../../../core/data/portfolio.models';
import { ProgressRing } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Checkbox } from '../../../../shared/ui/checkbox/checkbox';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { shortDate } from '../../data/dates';
import { formatQty } from '../../data/holdings';
import { parseItNumber, toFieldText } from '../../data/parse-number';
import { platformMark } from '../../data/platforms';
import { PositionsApi } from '../../data/positions-api';
import { CsvRowRaw, ImportDto, TxKind } from '../../data/positions.dto';

interface ReviewRow {
  id: string;
  name: string;
  unit: string;
  /** Quantity read from the file. */
  quantity: number;
  /** Amount of the operation. */
  value: number;
  /** Effect on the platform total once saved. */
  change: number;
  /** Recognition confidence 0–100 (the server's). */
  confidence: number;
  /** The quantity must be checked by hand before the row can be saved. */
  review: boolean;
  /** Why the row can't be saved at all (not in the catalog, already imported); `null` when it can. */
  blocked: string | null;
  included: boolean;
  /** Quantity confirmed by hand. */
  corrected: boolean;
  /** Operation and date, e.g. "Acquisto · 3 nov". */
  operation: string;
  /** 1-based line in the file. */
  line?: number;
}

/** Largest file `POST /imports/csv` accepts. */
const MAX_CSV_BYTES = 2 * 1024 * 1024;
/** File name recorded for pasted text. */
const PASTED_NAME = 'Testo incollato';
/** Menu value of "no platform". */
const NO_PLATFORM = '';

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

/** Sign of an operation on the platform total. */
const SIGN: Partial<Record<TxKind, number>> = { buy: 1, pac: 1, gift: 1, deposit: 1, sell: -1, withdrawal: -1, fee: -1, tax: -1 };

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function csvRow(row: ImportDto['rows'][number], holdings: HoldingDto[]): ReviewRow {
  const p = row.parsed;
  const raw = (row.raw ?? {}) as Partial<CsvRowRaw>;
  const kind = p.kind ?? 'buy';
  const holding = p.instrumentId ? holdings.find((h) => h.instrument?.id === p.instrumentId) : undefined;
  const quantity = p.quantity ?? 0;
  const value = round2(p.amount ?? quantity * (p.unitPrice ?? 0));
  const blocked = raw.matchedBy === 'none' || !p.instrumentId ? 'non nel catalogo' : raw.duplicate ? 'già importata' : null;
  // The server asks for a quantity on rows under its threshold; trades read without one need it too.
  const review = !blocked && (row.needsReview || (TRADES.includes(kind) && !(quantity > 0)));
  const operation = [TX_LABEL[kind] ?? kind, p.tradeDate ? shortDate(p.tradeDate) : null].filter(Boolean).join(' · ');
  return {
    id: row.id,
    name: p.name ?? holding?.name ?? `Riga ${raw.line ?? ''}`.trim(),
    unit: holding?.instrument?.ticker ?? 'quote',
    quantity,
    value,
    change: (SIGN[kind] ?? 0) * value,
    confidence: Math.round(row.confidence * 100),
    review,
    blocked,
    included: !blocked && !review,
    corrected: false,
    operation,
    line: raw.line,
  };
}

/**
 * 3.7 Importa — operations from a bank or broker export, on the active account. Three steps on one screen:
 * 1. choose the platform and the source (a CSV file, or its text pasted);
 * 2. the server parses it (`POST /imports/csv`) into a pending import: review the rows, fix unclear quantities,
 *    untick what you don't want;
 * 3. confirm (`/imports/{id}/confirm`) or discard (`/imports/{id}/reject`, also when leaving the screen).
 *
 * Screenshots are listed but not offered: the API has no endpoint that reads an image yet (`POST /imports` only takes
 * rows already parsed by the client), and the screen never shows invented rows.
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
  ],
  templateUrl: './ai-import-page.html',
  styleUrl: './ai-import-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiImportPage {
  private readonly nav = inject(NavigationHistory);
  private readonly positions = inject(PositionsApi);
  private readonly snackbar = inject(Snackbar);

  /** `?platform=<id>`: the platform the operations go to (from 3.1 Collegamenti or a new platform). */
  readonly platformParam = input<string | undefined>(undefined, { alias: 'platform' });

  protected readonly canWrite = this.positions.canWrite;

  /* ───────── step 1: platform and source ───────── */

  /** Chosen platform id (`''` = none); starts from `?platform=`. */
  protected readonly platformId = linkedSignal(() => this.platformParam() ?? NO_PLATFORM);

  /** Platforms this account already uses (connections, positions) first, then the rest of the catalogue. */
  protected readonly platformItems = computed<MenuItem<string>[]>(() => {
    const used = new Set<string>([
      ...this.positions.activeConnections().map((c) => c.platformId),
      ...this.positions.holdings().flatMap((h) => (h.platform ? [h.platform.id] : [])),
    ]);
    const all = [...this.positions.platforms()].sort(
      (a, b) => Number(used.has(b.id)) - Number(used.has(a.id)) || a.name.localeCompare(b.name, 'it'),
    );
    return [
      { value: NO_PLATFORM, label: 'Nessuna piattaforma' },
      ...all.map((p) => ({ value: p.id, label: p.name, meta: used.has(p.id) ? 'in uso' : undefined })),
    ];
  });

  protected readonly platform = computed(() => {
    const id = this.csv()?.platformId ?? this.platformId();
    return id ? (this.positions.platforms().find((p) => p.id === id) ?? null) : null;
  });
  protected readonly platformName = computed(() => this.platform()?.name ?? 'Nessuna piattaforma');
  protected readonly mark = computed(() =>
    platformMark(this.platform() ?? { slug: 'csv', initials: '?', color: 'primary' }, true),
  );

  /** Pasted text sheet. */
  protected readonly pasteOpen = signal(false);
  protected readonly pasted = signal('');
  protected readonly pasteError = signal('');

  /* ───────── step 2: review ───────── */

  /** The pending import under review; `null` on the start step. */
  protected readonly csv = signal<ImportDto | null>(null);
  protected readonly step = computed(() => (this.csv() ? 'review' : 'start'));

  /** Open positions on the platform the rows go to (positions without a platform when none is chosen). */
  private readonly platformHoldings = computed(() => {
    const id = this.platform()?.id ?? null;
    return this.positions.holdings().filter((h) => !h.closedAt && (h.platform?.id ?? null) === id);
  });

  protected readonly rows = linkedSignal<ReviewRow[]>(() => {
    const batch = this.csv();
    return batch ? batch.rows.map((r) => csvRow(r, this.platformHoldings())) : [];
  });

  protected readonly fileName = computed(() => this.csv()?.fileName ?? '');
  protected readonly badge = computed(() => {
    const n = this.rows().length;
    return `${n} ${n === 1 ? 'operazione letta' : 'operazioni lette'}`;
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

  protected readonly saveLabel = computed(() => {
    const n = this.selectedCount();
    if (this.saving()) return 'Salvataggio…';
    return n === 1 ? 'Salva 1 operazione' : `Salva ${n} operazioni`;
  });

  /** Platform total before the import. */
  protected readonly previousTotal = computed(() => round2(this.platformHoldings().reduce((t, h) => t + h.value, 0)));
  /** Platform total once the selected rows are saved (estimate). */
  protected readonly newTotal = computed(() => this.rows().reduce((t, r) => (r.included ? t + r.change : t), this.previousTotal()));
  protected readonly totalChange = computed(
    () => `${formatEuro(this.previousTotal(), { decimals: 2 })} → ${formatEuro(this.newTotal(), { decimals: 2 })}`,
  );
  protected readonly totalDelta = computed(() => this.newTotal() - this.previousTotal());
  protected readonly totalDeltaText = computed(() => formatEuro(this.totalDelta(), { decimals: 2, signed: true }));

  protected readonly warningText = computed(() => {
    const names = this.needsCheck().map((r) => r.name);
    const subject = names.length === 1 ? `${names[0]} non è chiaro` : `${names.join(' e ')} non sono chiari`;
    return `${subject} nel file: tocca la matita per scrivere la quantità giusta.`;
  });

  protected readonly blockedText = computed(() => {
    const n = this.blocked().length;
    return n === 1
      ? '1 riga non verrà salvata: lo strumento non è nel catalogo o l’operazione è già stata importata.'
      : `${n} righe non verranno salvate: lo strumento non è nel catalogo o l’operazione è già stata importata.`;
  });

  protected rowCaption(r: ReviewRow): string {
    const qty = `${formatQty(r.quantity)} ${r.unit}`;
    const what = r.quantity > 0 ? `${r.operation} · ${qty}` : r.operation;
    if (r.blocked) return `${what} · ${r.blocked}`;
    if (this.isLow(r)) return r.quantity > 0 ? `${what}? · da controllare` : `${what} · quantità mancante`;
    if (r.corrected) return `${what} · corretto a mano`;
    return what;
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
  /** A CSV amount is what was paid: a corrected quantity keeps it, so only the implied price changes. */
  protected readonly sheetText = computed(() => {
    const r = this.editing();
    const where = r?.line ? ` alla riga ${r.line}` : '';
    return `Nel file la quantità${where} non è chiara. Controlla l'export di ${this.platformName()} e scrivila qui: l'importo resta ${formatEuro(r?.value ?? 0, { decimals: 2 })}.`;
  });

  protected edit(r: ReviewRow): void {
    if (r.blocked) return;
    this.editing.set(r);
    const decimals = (formatQty(r.quantity).split(',')[1] ?? '').length;
    this.draft.set(r.quantity > 0 ? toFieldText(r.quantity, Math.max(1, decimals)) : '');
    this.sheetOpen.set(true);
  }

  protected confirmEdit(): void {
    const r = this.editing();
    const qty = this.draftQty();
    if (!r || !(qty > 0)) return;
    this.rows.update((rows) => rows.map((x) => (x.id === r.id ? { ...x, quantity: qty, corrected: true, included: true } : x)));
    this.sheetOpen.set(false);
  }

  /* ───────── reading ───────── */
  protected readonly reading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Set once the import is confirmed, so leaving the page doesn't discard it. */
  private confirmed = false;

  constructor() {
    // Leaving without saving discards the pending import (nothing was recorded).
    inject(DestroyRef).onDestroy(() => this.discard());
    // Another account: what was read belongs to the previous one, start over.
    let account = this.positions.accountId();
    effect(() => {
      const next = this.positions.accountId();
      if (next === account) return;
      account = next;
      untracked(() => {
        this.csv.set(null);
        this.error.set(null);
        this.platformId.set(NO_PLATFORM);
      });
    });
  }

  private discard(): void {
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
    if (/\.(png|jpe?g|heic|webp|gif|pdf)$/i.test(file.name)) {
      this.error.set('Per ora si possono leggere solo file CSV: esporta le operazioni in CSV dalla tua banca o dal broker.');
      return;
    }
    const content = await file.text();
    const err = await this.read(file.name.slice(0, 200), content);
    if (err) this.error.set(err);
  }

  protected async readPasted(): Promise<void> {
    const text = this.pasted().trim();
    if (!text) {
      this.pasteError.set('Incolla le righe dell’export, con la riga dei titoli delle colonne.');
      return;
    }
    this.pasteError.set('');
    const err = await this.read(PASTED_NAME, text);
    if (err) this.pasteError.set(err);
    else {
      this.pasteOpen.set(false);
      this.pasted.set('');
    }
  }

  /** Sends the text to the server parser; returns an error message, or `null` once the rows are on screen. */
  private async read(fileName: string, content: string): Promise<string | null> {
    if (this.reading()) return null;
    this.reading.set(true);
    try {
      const batch = await this.positions.createCsvImport({ fileName, platformId: this.platformId() || undefined, content });
      if (!batch.rows.length) {
        void this.positions.rejectImport(batch.id).catch(() => undefined);
        return 'Nel testo non ho trovato operazioni: controlla che ci sia la riga con i titoli delle colonne.';
      }
      this.discard();
      this.confirmed = false;
      this.csv.set(batch);
      return null;
    } catch (err) {
      return errorMessage(err);
    } finally {
      this.reading.set(false);
    }
  }

  /** Back to step 1: the pending import is discarded. */
  protected startOver(): void {
    this.discard();
    this.csv.set(null);
    this.error.set(null);
  }

  /* ───────── step 3: save ───────── */

  protected async save(): Promise<void> {
    const batch = this.csv();
    if (!batch || this.selectedCount() === 0 || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      // Rows checked or corrected by hand carry their quantity; the others are rejected by the server.
      const selected = this.rows().filter((r) => r.included && !r.blocked);
      await this.positions.confirmImport(
        batch.id,
        selected.map((r) => (r.review || r.corrected ? { id: r.id, quantity: r.quantity } : { id: r.id })),
      );
      this.confirmed = true;
      const n = selected.length;
      this.snackbar.show(n === 1 ? '1 operazione importata' : `${n} operazioni importate`);
      this.nav.finish('/positions');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
