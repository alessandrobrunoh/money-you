import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { errorMessage } from '../../../core/api/api-error';
import { CategoriesStore, CategoryDto } from '../../../core/data/categories-store';
import { CATEGORY_COLORS, categoryColor, nextCategoryColor } from '../../../core/data/category-colors';
import { CATEGORY_ROLES, CategoryRole } from '../../../core/data/category-roles';
import { ActionHint } from '../action-hint/action-hint';
import { BottomSheet } from '../bottom-sheet/bottom-sheet';
import { Button } from '../button/button';
import { MenuItem } from '../menu/menu';
import { Select } from '../select/select';
import { Snackbar } from '../snackbar/snackbar';
import { TextField } from '../text-field/text-field';

/** Longest name the server accepts. */
const LABEL_MAX = 60;

/**
 * Sheet to create an asset category, or rename and recolour one (`category` set). Used by the "Categorie" screen and
 * inline wherever a category is chosen ("Nuova categoria"), so the flow never has to be left. Emits the saved
 * category; server refusals stay in the sheet.
 *
 * @example
 * <mu-category-sheet [(open)]="newCategory" (saved)="categoryId.set($event.id)" />
 * <mu-category-sheet [(open)]="editOpen" [category]="editing()" />
 */
@Component({
  selector: 'mu-category-sheet',
  imports: [ActionHint, BottomSheet, Button, Select, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="category() ? 'Modifica categoria' : 'Nuova categoria'">
      <p class="mu-body-m mu-text-variant text">
        @if (category()) {
          Nome, tipo e colore valgono ovunque: allocazione, target del piano e posizioni.
        } @else {
          Un gruppo per le tue posizioni, ad esempio «Immobili», «Fondo emergenze» o «Obbligazioni».
        }
      </p>
      <mu-text-field
        #nameField
        label="Nome"
        strong
        [maxlength]="labelMax"
        [error]="nameError()"
        [(value)]="name"
        (valueChange)="error.set(null)"
        (enter)="save()"
      />
      <div class="role">
        <span class="role-text">
          <span class="mu-title-s">Tipo</span>
          <span class="mu-body-s mu-text-variant">{{ roleHint() }}</span>
        </span>
        <mu-select label="Tipo di categoria" placeholder="Dal nome" [options]="roleOptions" [(value)]="role" />
      </div>
      <div class="colors-head">
        <span class="mu-title-s" id="category-color-label">Colore</span>
        <span class="preview mu-body-m">
          <span class="dot" [style.background]="css()" aria-hidden="true"></span>
          {{ name().trim() || 'Anteprima' }}
        </span>
      </div>
      <div class="swatches" role="radiogroup" aria-labelledby="category-color-label" (keydown)="onKeydown($event)">
        @for (c of colors; track c.value; let i = $index) {
          <button
            type="button"
            role="radio"
            class="swatch"
            [style.--_c]="c.css"
            [class.selected]="c.value === color()"
            [attr.aria-checked]="c.value === color()"
            [attr.aria-label]="c.label"
            [attr.tabindex]="c.value === color() || (!knownColor() && i === 0) ? 0 : -1"
            (click)="color.set(c.value)"
          ></button>
        }
      </div>
      @if (error(); as message) {
        <p class="mu-body-s error" role="alert">{{ message }}</p>
      }
      <!-- a duplicate name is already explained in red under the field -->
      <mu-action-hint #hint [text]="nameError() ? '' : reason()" />
      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button
          mu-button
          size="m"
          type="button"
          [reason]="reason()"
          [disabled]="busy()"
          [attr.aria-describedby]="hint.id"
          (blocked)="hint.flash(); nameField.focus()"
          (click)="save()"
        >
          {{ busy() ? 'Salvataggio…' : category() ? 'Salva' : 'Crea categoria' }}
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .text,
    .error {
      margin: 0;
    }
    .error {
      color: var(--mu-error);
    }
    .role {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .role-text {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .colors-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .preview {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--mu-on-surface-variant);
    }
    .dot {
      flex-shrink: 0;
      width: 12px;
      height: 12px;
      border-radius: 50%;
    }
    .swatches {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 10px;
      justify-items: center;
    }
    .swatch {
      position: relative;
      width: 44px;
      height: 44px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: var(--_c);
      cursor: pointer;
      transition:
        border-radius var(--mu-dur-short) var(--mu-ease-standard),
        box-shadow var(--mu-dur-short) var(--mu-ease-standard);
      &.selected {
        border-radius: 14px;
        box-shadow:
          0 0 0 3px var(--mu-surface-container-low),
          0 0 0 5px var(--mu-on-surface);
      }
      &:focus-visible {
        outline: 3px solid var(--mu-primary);
        outline-offset: 4px;
      }
      /* 48px hit area around the 44px swatch (the 10px grid gap keeps neighbours apart) */
      &::after {
        content: '';
        position: absolute;
        inset: -2px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategorySheet {
  private readonly store = inject(CategoriesStore);
  private readonly snackbar = inject(Snackbar);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Open state (two-way bindable). */
  readonly open = model(false);
  /** The category to edit; `null` creates a new one. */
  readonly category = input<CategoryDto | null>(null);
  /** Emitted with the created or updated category. */
  readonly saved = output<CategoryDto>();

  protected readonly colors = CATEGORY_COLORS;
  protected readonly labelMax = LABEL_MAX;
  protected readonly name = signal('');
  protected readonly color = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** What the category holds; `null` on a new one lets the server infer it from the name. */
  protected readonly role = signal<CategoryRole | null>(null);
  /** Labels only: the menu is too narrow for the descriptions, shown under "Tipo" once chosen. */
  protected readonly roleOptions: MenuItem<CategoryRole | null>[] = CATEGORY_ROLES.map((r) => ({
    value: r.value,
    label: r.label,
    icon: r.icon,
  }));
  /** What the chosen type holds, or why it matters while none is chosen. */
  protected readonly roleHint = computed(() => {
    const r = CATEGORY_ROLES.find((o) => o.value === this.role());
    return r ? r.description : 'Serve per rischio, report e modelli di piano';
  });

  protected readonly css = computed(() => categoryColor(this.color()));
  protected readonly knownColor = computed(() => CATEGORY_COLORS.some((c) => c.value === this.color()));

  /** Another category already has this name (the server only checks keys, but two equal names are confusing). */
  protected readonly nameError = computed(() => {
    const n = this.name().trim().toLocaleLowerCase('it');
    if (!n) return null;
    const self = this.category()?.id;
    return this.store.categories().some((c) => c.id !== self && c.label.toLocaleLowerCase('it') === n)
      ? 'Esiste già una categoria con questo nome'
      : null;
  });
  protected readonly valid = computed(() => !!this.name().trim() && !this.nameError());
  /** Why "Crea categoria" / "Salva" can't run yet (button `reason` + `mu-action-hint`). */
  protected readonly reason = computed(() => (this.name().trim() ? (this.nameError() ?? '') : 'Dai un nome alla categoria'));

  constructor() {
    // Fresh form at every opening.
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        const c = this.category();
        this.name.set(c?.label ?? '');
        this.color.set(c?.color ?? nextCategoryColor(this.store.categories().map((x) => x.color)));
        this.role.set(c?.role ?? null);
        this.error.set(null);
        this.busy.set(false);
      });
    });
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const c = this.category();
      const saved = c
        ? await this.store.update(c.id, { label: this.name(), color: this.color(), role: this.role() ?? undefined })
        : await this.store.create(this.name(), this.color(), this.role() ?? undefined);
      this.saved.emit(saved);
      this.open.set(false);
      this.snackbar.show(c ? `Categoria ${saved.label} aggiornata` : `Categoria ${saved.label} creata`);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected onKeydown(e: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    const opts = [...this.host.querySelectorAll<HTMLButtonElement>('.swatch')];
    const i = opts.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1 : (i + step + opts.length) % opts.length;
    opts[next]?.focus();
    opts[next]?.click();
  }
}
