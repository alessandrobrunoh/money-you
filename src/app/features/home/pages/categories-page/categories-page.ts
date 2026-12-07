import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { CategoriesStore, CategoryDto } from '../../../../core/data/categories-store';
import { categoryColor } from '../../../../core/data/category-colors';
import { categoryRoleLabel } from '../../../../core/data/category-roles';
import { HouseholdStore } from '../../../../core/data/household-store';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { formatPercent } from '../../../../shared/format';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { CategorySheet } from '../../../../shared/ui/category-sheet/category-sheet';
import { Fab } from '../../../../shared/ui/fab/fab';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { Select } from '../../../../shared/ui/select/select';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';

interface CategoryRow {
  category: CategoryDto;
  color: string;
  /** "3 posizioni · 41,2% · target 40%". */
  supporting: string;
  positions: number;
  first: boolean;
  last: boolean;
}

type RowAction = 'open' | 'edit' | 'delete';

const ROW_MENU: MenuItem<RowAction>[] = [
  { value: 'open', label: 'Vedi le posizioni', icon: 'list' },
  { value: 'edit', label: 'Modifica nome, tipo e colore', icon: 'edit' },
  { value: 'delete', label: 'Elimina', icon: 'delete', danger: true },
];

/**
 * 2.7 Categorie — the account's asset categories (the allocation buckets of Home, the plan targets and rebalancing):
 * create, rename, recolour, reorder and delete them. Deleting moves the open positions to another category first;
 * the server refuses it while closed positions or a saved plan still use the category, and the sheet says why.
 */
@Component({
  selector: 'mu-categories-page',
  imports: [
    RouterLink,
    BottomSheet,
    Button,
    Callout,
    CategorySheet,
    Fab,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Menu,
    Page,
    Select,
    TopAppBar,
  ],
  templateUrl: './categories-page.html',
  styleUrl: './categories-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoriesPage {
  protected readonly store = inject(CategoriesStore);
  private readonly portfolio = inject(PortfolioStore);
  private readonly snackbar = inject(Snackbar);
  private readonly household = inject(HouseholdStore);
  private readonly router = inject(Router);

  protected readonly canWrite = this.store.canWrite;
  protected readonly rowMenu = ROW_MENU;

  protected readonly rows = computed<CategoryRow[]>(() => {
    const list = this.store.categories();
    const counts = this.store.positionCounts();
    const alloc = new Map((this.portfolio.summary()?.allocation.categories ?? []).map((c) => [c.categoryId, c]));
    return list.map((c, i) => {
      const n = counts.get(c.id) ?? 0;
      const a = alloc.get(c.id);
      const parts = [categoryRoleLabel(c.role), n === 0 ? 'nessuna posizione' : n === 1 ? '1 posizione' : `${n} posizioni`];
      if (a && n > 0) parts.push(formatPercent(a.weightPct));
      if (a?.targetPct !== null && a?.targetPct !== undefined) parts.push(`target ${formatPercent(a.targetPct)}`);
      return {
        category: c,
        color: categoryColor(c.color),
        supporting: parts.join(' · '),
        positions: n,
        first: i === 0,
        last: i === list.length - 1,
      };
    });
  });

  /** Categories belong to one account: say which ("Conto Personale · 6 categorie"). */
  protected readonly subtitle = computed(() => {
    const n = this.store.categories().length;
    if (!this.store.loaded()) return '';
    const count = n === 1 ? '1 categoria' : `${n} categorie`;
    const account = this.household.activeAccount().name;
    return account ? `Conto ${account} · ${count}` : count;
  });
  protected readonly accountName = computed(() => this.household.activeAccount().name);

  protected readonly loadError = computed(() => {
    const err = this.store.error();
    return err && !this.store.loaded() ? errorMessage(err) : null;
  });

  /** Error of the last reorder. */
  protected readonly error = signal<string | null>(null);
  protected readonly moving = signal(false);

  protected async move(row: CategoryRow, step: -1 | 1): Promise<void> {
    if (this.moving()) return;
    this.moving.set(true);
    this.error.set(null);
    try {
      await this.store.move(row.category.id, step);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.moving.set(false);
    }
  }

  /* ───────── create / edit ───────── */
  protected readonly sheetOpen = signal(false);
  protected readonly editing = signal<CategoryDto | null>(null);

  protected create(): void {
    this.editing.set(null);
    this.sheetOpen.set(true);
  }

  protected onRowMenu(action: RowAction, row: CategoryRow): void {
    if (action === 'open') {
      this.router.navigate(['/home/allocation', row.category.key]);
    } else if (action === 'edit') {
      this.editing.set(row.category);
      this.sheetOpen.set(true);
    } else {
      this.askDelete(row);
    }
  }

  /* ───────── delete ───────── */
  protected readonly deleteOpen = signal(false);
  protected readonly deleting = signal<CategoryRow | null>(null);
  protected readonly deleteBusy = signal(false);
  protected readonly deleteError = signal<{ message: string; hint: string } | null>(null);

  /** Categories the positions of the one being deleted can go to. */
  protected readonly targets = computed<MenuItem<string>[]>(() =>
    this.store
      .categories()
      .filter((c) => c.id !== this.deleting()?.category.id)
      .map((c) => ({ value: c.id, label: c.label })),
  );
  protected readonly moveTo = linkedSignal(() => this.targets()[0]?.value ?? '');
  protected readonly lastOne = computed(() => this.store.categories().length <= 1);

  /**
   * Saved plans that keep the category (checked when the sheet opens, so positions are never moved for a delete the
   * server would refuse). `null` while checking.
   */
  protected readonly usedBy = signal<string[] | null>(null);

  protected async askDelete(row: CategoryRow): Promise<void> {
    this.deleting.set(row);
    this.deleteError.set(null);
    this.usedBy.set(null);
    this.deleteOpen.set(true);
    // A failed check (e.g. no permission to read plans) leaves the decision to the server.
    const plans = await this.store.plansUsing(row.category.id).catch(() => []);
    if (this.deleting() === row) this.usedBy.set(plans);
  }

  /** "Rinomina" from a refused delete. */
  protected renameInstead(): void {
    const row = this.deleting();
    this.deleteOpen.set(false);
    if (row) this.onRowMenu('edit', row);
  }

  protected async confirmDelete(): Promise<void> {
    const row = this.deleting();
    if (!row || this.deleteBusy() || this.lastOne() || this.usedBy()?.length !== 0) return;
    this.deleteBusy.set(true);
    this.deleteError.set(null);
    try {
      let moved = 0;
      const to = this.targets().find((t) => t.value === this.moveTo())?.label;
      if (row.positions > 0) {
        if (!this.moveTo()) return;
        moved = await this.store.movePositions(row.category.id, this.moveTo());
      }
      await this.store.remove(row.category.id);
      this.deleteOpen.set(false);
      this.snackbar.show(
        moved && to
          ? `${row.category.label} eliminata · ${moved === 1 ? '1 posizione spostata' : `${moved} posizioni spostate`} in ${to}`
          : `${row.category.label} eliminata`,
      );
    } catch (err) {
      this.deleteError.set({ message: errorMessage(err), hint: refusalHint(err) });
    } finally {
      this.deleteBusy.set(false);
    }
  }
}

/** What to do when the server keeps the category (409). */
function refusalHint(err: unknown): string {
  const e = ApiError.from(err);
  if (e.status !== 409) return '';
  if (/piano/i.test(e.message)) {
    return 'I piani salvati, anche quelli archiviati, tengono un target per ogni categoria: finché esistono, la categoria resta. Puoi rinominarla.';
  }
  return 'Le posizioni chiuse restano nello storico per il calcolo delle tasse, quindi la categoria non si può eliminare. Puoi rinominarla.';
}
