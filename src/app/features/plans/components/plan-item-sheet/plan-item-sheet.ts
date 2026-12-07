import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { formatEuro, formatInputAmount } from '../../../../shared/format';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { MenuItem } from '../../../../shared/ui/menu/menu';
import { SearchBar } from '../../../../shared/ui/search-bar/search-bar';
import { Select } from '../../../../shared/ui/select/select';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { KIND_LABEL, parseNumber, pctLabel } from '../../data/plan-view';
import { instrumentSearchResource } from '../../data/plans-api';
import { AssetCategoryDto, InstrumentDto, PlanItemInput, PlanItemKind, PlatformDto } from '../../data/plans.dto';

type Mode = 'pct' | 'amount';

const KIND_OPTIONS: ChipOption<PlanItemKind>[] = (['investment', 'savings', 'spending', 'trading'] as const).map((k) => ({
  value: k,
  label: KIND_LABEL[k],
}));
const MODE_OPTIONS: ChipOption<Mode>[] = [
  { value: 'pct', label: '% del totale' },
  { value: 'amount', label: 'Importo fisso' },
];
/** Select value for "no category / no platform". */
const NONE = '';

/**
 * A row of the plan builder (4.2): what to buy (an instrument from the catalog, or just a name for savings and
 * spending), its kind, portfolio category and platform, and its share of the month as a percentage or a fixed amount.
 * Nothing is saved here: the builder keeps the rows and writes them on "Continua".
 */
@Component({
  selector: 'mu-plan-item-sheet',
  imports: [ActionHint, BottomSheet, Button, ChipSet, List, ListIcon, ListItem, SearchBar, Select, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="item() ? 'Modifica voce' : 'Nuova voce'">
      @if (instrument(); as ins) {
        <mu-list>
          <mu-list-item [headline]="ins.name" [supporting]="ins.ticker + ' · ' + kindOf(ins)">
            <mu-list-icon leading icon="show_chart" shape="cookie" />
            <button trailing mu-button="text" type="button" (click)="clearInstrument()">Cambia</button>
          </mu-list-item>
        </mu-list>
      } @else {
        <mu-search-bar label="Strumento (facoltativo)" placeholder="Cerca ETF, azione, crypto, bond…" [(value)]="query" />
        @if (results().length) {
          <mu-list>
            @for (r of results(); track r.id) {
              <button mu-list-item type="button" [headline]="r.name" [supporting]="r.ticker + ' · ' + kindOf(r)" (click)="pick(r)">
                <mu-list-icon leading icon="add" shape="circle" />
              </button>
            }
          </mu-list>
        } @else if (query().trim().length >= 2 && !searching()) {
          <p class="mu-body-s mu-text-variant hint">Nessuno strumento trovato: puoi lasciare solo il nome.</p>
        }
      }

      <mu-text-field label="Nome della voce" placeholder="Es. Azionario globale" [maxlength]="80" [(value)]="label" />

      <div class="group">
        <span class="mu-label-l mu-text-variant">Tipo</span>
        <mu-chip-set label="Tipo" wrap [options]="kindOptions" [(value)]="kind" />
      </div>

      <div class="selects">
        <div class="group">
          <span class="mu-label-l mu-text-variant">Categoria</span>
          <mu-select label="Categoria" [options]="categoryOptions()" [(value)]="categoryId" />
        </div>
        <div class="group">
          <span class="mu-label-l mu-text-variant">Piattaforma</span>
          <mu-select label="Piattaforma" [options]="platformOptions()" [(value)]="platformId" />
        </div>
      </div>

      <div class="group">
        <span class="mu-label-l mu-text-variant">Quanto ogni mese</span>
        <mu-chip-set label="Quanto ogni mese" [options]="modeOptions" [(value)]="mode" />
      </div>
      <mu-text-field
        [label]="mode() === 'pct' ? 'Percentuale' : 'Importo'"
        inputmode="decimal"
        [prefix]="mode() === 'amount' ? '€' : undefined"
        [suffix]="mode() === 'pct' ? '%' : undefined"
        placeholder="0"
        [error]="valueError()"
        [supportingText]="equivalent()"
        [(value)]="valueText"
      />

      <mu-action-hint #hint [text]="reason()" />

      <ng-container actions>
        @if (item()) {
          <button mu-button="text" class="danger" icon="delete" type="button" (click)="remove()">Elimina</button>
        } @else {
          <button mu-button="text" type="button" (click)="open.set(false)">Annulla</button>
        }
        <button
          mu-button
          size="m"
          type="button"
          [reason]="reason()"
          [attr.aria-describedby]="hint.id"
          (blocked)="hint.flash()"
          (click)="save()"
        >
          {{ item() ? 'Fatto' : 'Aggiungi' }}
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .group {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
    }
    .selects {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
    }
    .hint {
      margin: 0;
    }
    .danger {
      color: var(--mu-error);
      margin-inline-end: auto;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanItemSheet {
  readonly open = model(false);
  /** The row to edit, or `null` to add one. Read when the sheet opens. */
  readonly item = input<PlanItemInput | null>(null);
  /** What the plan divides every month. */
  readonly monthly = input(0);
  /** Share (points) not given to the other rows yet: a new row starts from it. */
  readonly free = input(0);
  readonly categories = input<readonly AssetCategoryDto[]>([]);
  readonly platforms = input<readonly PlatformDto[]>([]);
  /** Known instruments, to show the one an existing row points to. */
  readonly instruments = input<ReadonlyMap<string, InstrumentDto>>(new Map());

  readonly saved = output<PlanItemInput>();
  readonly removed = output<void>();

  protected readonly kindOptions = KIND_OPTIONS;
  protected readonly modeOptions = MODE_OPTIONS;

  protected readonly query = signal('');
  private readonly searchRes = instrumentSearchResource(this.query);
  protected readonly searching = computed(() => this.searchRes.isLoading());
  protected readonly results = computed(() => (this.searchRes.hasValue() ? this.searchRes.value() : []));

  protected readonly instrument = signal<InstrumentDto | null>(null);
  protected readonly label = signal('');
  protected readonly kind = signal<PlanItemKind>('investment');
  protected readonly categoryId = signal<string>(NONE);
  protected readonly platformId = signal<string>(NONE);
  protected readonly mode = signal<Mode>('pct');
  protected readonly valueText = signal('');

  protected readonly categoryOptions = computed<MenuItem<string>[]>(() => [
    ...this.categories().map((c) => ({ value: c.id, label: c.label })),
    { value: NONE, label: 'Nessuna' },
  ]);
  protected readonly platformOptions = computed<MenuItem<string>[]>(() => [
    ...this.platforms().map((p) => ({ value: p.id, label: p.name })),
    { value: NONE, label: 'Nessuna' },
  ]);

  private readonly value = computed(() => parseNumber(this.valueText()));
  protected readonly valueError = computed(() => {
    if (!this.valueText().trim()) return null;
    const v = this.value();
    if (v === null || v <= 0) return 'Inserisci un numero maggiore di zero';
    if (this.mode() === 'pct' && v > 100) return 'Al massimo 100%';
    if (this.mode() === 'amount' && v > this.monthly()) {
      return `Più di quanto dividi ogni mese (${formatEuro(this.monthly())})`;
    }
    return null;
  });
  /** "= € 120 al mese" / "= 12% del totale". */
  protected readonly equivalent = computed(() => {
    const v = this.value();
    if (v === null || v <= 0 || this.valueError() || this.monthly() <= 0) return '';
    return this.mode() === 'pct'
      ? `= ${formatEuro((this.monthly() * v) / 100, { decimals: 2, per: 'mese' })}`
      : `= ${pctLabel((v / this.monthly()) * 100)} del totale`;
  });

  protected readonly reason = computed(() => {
    if (!this.label().trim()) return 'Dai un nome alla voce';
    if (!this.valueText().trim()) return this.mode() === 'pct' ? 'Inserisci la percentuale' : 'Inserisci l’importo';
    return this.valueError() ? 'Correggi la quota' : '';
  });

  protected kindOf(i: InstrumentDto): string {
    return i.kind.toUpperCase();
  }

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.reset());
    });
  }

  private reset(): void {
    const it = this.item();
    this.query.set('');
    this.instrument.set(it?.instrumentId ? (this.instruments().get(it.instrumentId) ?? null) : null);
    this.label.set(it?.label ?? '');
    this.kind.set(it?.kind ?? 'investment');
    this.categoryId.set(it?.categoryId ?? NONE);
    this.platformId.set(it?.platformId ?? NONE);
    const byAmount = it ? it.pct === null || it.pct === undefined : false;
    this.mode.set(byAmount ? 'amount' : 'pct');
    const pct = it ? it.pct : Math.max(0, Math.round(this.free() * 10) / 10);
    this.valueText.set(byAmount ? formatInputAmount(it?.amount ?? 0) : pct ? formatInputAmount(pct) : '');
  }

  /** Picking an instrument names the row and files it under the instrument's usual category. */
  protected pick(i: InstrumentDto): void {
    const previous = this.instrument();
    this.instrument.set(i);
    if (!this.label().trim() || this.label() === previous?.name) this.label.set(i.name);
    if (this.kind() === 'savings' || this.kind() === 'spending') this.kind.set('investment');
    const cat = this.categories().find((c) => c.key === i.defaultCategory);
    if (cat) this.categoryId.set(cat.id);
  }

  protected clearInstrument(): void {
    this.instrument.set(null);
  }

  protected save(): void {
    if (this.reason()) return;
    const v = this.value()!;
    const it = this.item();
    this.saved.emit({
      ...(it?.id ? { id: it.id } : {}),
      kind: this.kind(),
      label: this.label().trim(),
      categoryId: this.categoryId() || null,
      instrumentId: this.instrument()?.id ?? (this.instrument() === null && it?.instrumentId && !this.instruments().has(it.instrumentId) ? it.instrumentId : null),
      platformId: this.platformId() || null,
      pct: this.mode() === 'pct' ? Math.round(v * 100) / 100 : null,
      amount: this.mode() === 'amount' ? Math.round(v * 100) / 100 : null,
      pacDay: it?.pacDay ?? null,
    });
    this.open.set(false);
  }

  protected remove(): void {
    this.removed.emit();
    this.open.set(false);
  }
}
