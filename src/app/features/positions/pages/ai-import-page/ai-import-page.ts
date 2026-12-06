import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ProgressRing } from '../../../../shared/charts';
import { formatEuro, formatNumber } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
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
import { CONFIDENCE_THRESHOLD, IMPORT_FILE, RECOGNISED_ROWS, RecognisedRow } from '../../data/ai-import.mock';
import { parseItNumber, toFieldText } from '../../data/parse-number';

interface ReviewRow extends RecognisedRow {
  included: boolean;
  /** Quantity confirmed by hand. */
  corrected: boolean;
}

const initialRows = (): ReviewRow[] =>
  RECOGNISED_ROWS.map((r) => ({ ...r, included: r.confidence >= CONFIDENCE_THRESHOLD, corrected: false }));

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
    Avatar,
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

  protected readonly file = IMPORT_FILE;
  protected readonly threshold = CONFIDENCE_THRESHOLD;
  protected readonly rows = signal<ReviewRow[]>(initialRows());

  protected readonly needsCheck = computed(() =>
    this.rows().filter((r) => r.confidence < CONFIDENCE_THRESHOLD && !r.corrected),
  );

  protected readonly selectedCount = computed(() => this.rows().filter((r) => r.included).length);

  protected readonly saveLabel = computed(() => {
    const n = this.selectedCount();
    return n === 1 ? 'Salva 1 posizione' : `Salva ${n} posizioni`;
  });

  /** Platform total once the selected rows are saved. */
  protected readonly newTotal = computed(() =>
    this.rows().reduce((t, r) => (r.included ? t + r.value - r.previousValue : t), this.file.previousTotal),
  );
  protected readonly totalChange = computed(
    () => `${formatEuro(this.file.previousTotal, { decimals: 2 })} → ${formatEuro(this.newTotal(), { decimals: 2 })}`,
  );
  protected readonly totalDelta = computed(() => this.newTotal() - this.file.previousTotal);
  protected readonly totalDeltaText = computed(() => formatEuro(this.totalDelta(), { decimals: 2, signed: true }));

  protected readonly warningText = computed(() => {
    const names = this.needsCheck().map((r) => r.name);
    const subject = names.length === 1 ? `${names[0]} non è chiaro` : `${names.join(' e ')} non sono chiari`;
    return `${subject} nello screenshot: tocca la riga per correggere la quantità.`;
  });

  protected rowCaption(r: ReviewRow): string {
    const qty = `${formatNumber(r.quantity, { decimals: r.decimals })} ${r.unit}`;
    if (r.confidence < CONFIDENCE_THRESHOLD && !r.corrected) return `${qty}? · poco leggibile`;
    if (r.corrected) return `${qty} · corretto a mano`;
    const diff = r.quantity - r.previousQuantity;
    return Math.abs(diff) < 1e-9 ? `${qty} · invariato` : `${qty} · ${formatNumber(diff, { decimals: r.decimals, signed: true })} ${r.unit}`;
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
    return r && this.draftQty() > 0 ? (r.value / r.quantity) * this.draftQty() : 0;
  });
  protected readonly draftValueText = computed(() => formatEuro(this.draftValue(), { decimals: 2 }));

  protected edit(r: ReviewRow): void {
    this.editing.set(r);
    this.draft.set(toFieldText(r.quantity, r.decimals));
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
  protected save(): void {
    if (this.selectedCount() === 0) return;
    this.router.navigate(['/positions']);
  }

  /** Mock: any new screenshot is "read" again from scratch. */
  protected anotherScreenshot(input: HTMLInputElement): void {
    if (input.files?.length) {
      this.rows.set(initialRows());
      input.value = '';
    }
  }
}
