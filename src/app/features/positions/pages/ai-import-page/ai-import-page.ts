import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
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
import { ImportRowInput } from '../../data/positions.dto';

interface ReviewRow {
  id: string;
  name: string;
  unit: string;
  /** Quantity read from the screenshot. */
  quantity: number;
  /** Quantity currently stored for the position. */
  previousQuantity: number;
  /** Value read from the screenshot. */
  value: number;
  /** Value currently stored for the position. */
  previousValue: number;
  /** Recognition confidence 0–100. */
  confidence: number;
  /** Matching open position on the platform. */
  holdingId: string | null;
  included: boolean;
  /** Quantity confirmed by hand. */
  corrected: boolean;
}

const EPSILON = 1e-9;

function toRow(s: SampleRow, holding: HoldingDto | undefined): ReviewRow {
  const previousQuantity = holding?.quantity ?? 0;
  const quantity = holding ? previousQuantity + s.delta : s.quantity;
  const price = holding?.price ?? holding?.avgPrice ?? s.price;
  return {
    id: s.ticker,
    name: holding?.name ?? s.name,
    unit: s.ticker,
    quantity,
    previousQuantity,
    value: Math.round(quantity * price * 100) / 100,
    previousValue: holding?.value ?? 0,
    confidence: s.confidence,
    holdingId: holding?.id ?? null,
    included: s.confidence >= CONFIDENCE_THRESHOLD,
    corrected: false,
  };
}

/** 3.7 Importa con AI — review what the agent read in a screenshot before saving it. */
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
  ],
  templateUrl: './ai-import-page.html',
  styleUrl: './ai-import-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiImportPage {
  private readonly router = inject(Router);
  private readonly positions = inject(PositionsApi);

  protected readonly threshold = CONFIDENCE_THRESHOLD;
  protected readonly fileName = SAMPLE_FILE.name;
  protected readonly canWrite = this.positions.canWrite;

  protected readonly platform = computed(
    () => this.positions.platforms().find((p) => p.slug === SAMPLE_FILE.platformSlug) ?? null,
  );
  protected readonly platformName = computed(() => this.platform()?.name ?? 'Kraken');
  protected readonly mark = computed(() =>
    platformMark(this.platform() ?? { slug: SAMPLE_FILE.platformSlug, initials: 'K', color: 'tertiary' }, true),
  );

  /** Open positions on the platform of the screenshot. */
  private readonly platformHoldings = computed(() => {
    const id = this.platform()?.id;
    return id ? this.positions.holdings().filter((h) => h.platform?.id === id) : [];
  });

  protected readonly rows = linkedSignal<ReviewRow[]>(() => this.readRows());

  private readRows(): ReviewRow[] {
    const held = this.platformHoldings();
    return SAMPLE_ROWS.map((s) => toRow(s, held.find((h) => h.instrument?.ticker === s.ticker)));
  }

  protected readonly needsCheck = computed(() =>
    this.rows().filter((r) => r.confidence < CONFIDENCE_THRESHOLD && !r.corrected),
  );

  protected readonly selectedCount = computed(() => this.rows().filter((r) => r.included).length);

  protected readonly saveLabel = computed(() => {
    const n = this.selectedCount();
    return n === 1 ? 'Salva 1 posizione' : `Salva ${n} posizioni`;
  });

  /** Platform total before the import. */
  protected readonly previousTotal = computed(() =>
    Math.round(this.platformHoldings().reduce((t, h) => t + h.value, 0) * 100) / 100,
  );
  /** Platform total once the selected rows are saved. */
  protected readonly newTotal = computed(() =>
    this.rows().reduce((t, r) => (r.included ? t + r.value - r.previousValue : t), this.previousTotal()),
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
    return `${subject} nello screenshot: tocca la riga per correggere la quantità.`;
  });

  protected rowCaption(r: ReviewRow): string {
    const qty = `${formatQty(r.quantity)} ${r.unit}`;
    if (r.confidence < CONFIDENCE_THRESHOLD && !r.corrected) return `${qty}? · poco leggibile`;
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
    return r && this.draftQty() > 0 && r.quantity > 0 ? (r.value / r.quantity) * this.draftQty() : 0;
  });
  protected readonly draftValueText = computed(() => formatEuro(this.draftValue(), { decimals: 2 }));

  protected edit(r: ReviewRow): void {
    this.editing.set(r);
    const decimals = (formatQty(r.quantity).split(',')[1] ?? '').length;
    this.draft.set(toFieldText(r.quantity, Math.max(1, decimals)));
    this.sheetOpen.set(true);
  }

  protected confirmEdit(): void {
    const r = this.editing();
    const qty = this.draftQty();
    if (!r || !(qty > 0)) return;
    const value = Math.round(this.draftValue() * 100) / 100;
    this.rows.update((rows) =>
      rows.map((x) => (x.id === r.id ? { ...x, quantity: qty, value, corrected: true, included: true } : x)),
    );
    this.sheetOpen.set(false);
  }

  /* ───────── actions ───────── */
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  /**
   * Sends the selected changes as an import (one buy/sell per changed quantity) and confirms it at once:
   * the review happened on this screen. Unchanged rows need no entry.
   */
  protected async save(): Promise<void> {
    if (this.selectedCount() === 0 || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const changed = this.rows().filter((r) => r.included && Math.abs(r.quantity - r.previousQuantity) > EPSILON);
      if (changed.length) await this.submit(changed);
      this.router.navigate(['/positions']);
    } catch (err) {
      this.error.set(err instanceof ApiError ? errorMessage(err) : (err as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  private async submit(changed: ReviewRow[]): Promise<void> {
    const today = isoDay(new Date());
    const rows: ImportRowInput[] = [];
    for (const r of changed) {
      const delta = r.quantity - r.previousQuantity;
      const qty = Math.abs(delta);
      const price = r.quantity > 0 ? r.value / r.quantity : 0;
      const target = r.holdingId
        ? { holdingId: r.holdingId }
        : { instrumentId: (await this.positions.findByTicker(r.unit))?.id, name: r.name };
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

  /** Fallback reader: any new screenshot is "read" again from scratch. */
  protected anotherScreenshot(input: HTMLInputElement): void {
    if (input.files?.length) {
      this.rows.set(this.readRows());
      input.value = '';
    }
  }
}
