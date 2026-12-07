import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { ApiClient, api } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { SessionService } from '../auth/session';
import { CategoryRole } from './category-roles';
import { PortfolioStore } from './portfolio-store';

/** `GET /accounts/{a}/categories`: an allocation bucket of the account (`routes/portfolio/categories.rs`). */
export interface CategoryDto {
  id: string;
  /** Lowercase slug, unique in the account; it never changes, even when the category is renamed. */
  key: string;
  label: string;
  /** Colour token, see `category-colors.ts`. */
  color: string;
  /** Display order, ascending. */
  sort: number;
  /** What the category holds (cash, equity, bond…): drives risk, reports and templates. Inferred when not set. */
  role: CategoryRole;
}

/** Longest key the server accepts. */
const KEY_MAX = 40;

/** "Immobili e auto" → "immobili-e-auto". */
export function categoryKey(label: string): string {
  const slug = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, KEY_MAX - 4)
    .replace(/-+$/, '');
  return slug || 'categoria';
}

/** First key free in the account: "immobili", "immobili-2", … */
function freeKey(label: string, taken: ReadonlySet<string>): string {
  const base = categoryKey(label);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Asset categories of the active account (`/accounts/{id}/categories`): create, rename, recolour, reorder, delete.
 * Every change reloads the list and the {@link PortfolioStore}, so allocation, targets and pickers follow at once.
 * Writing needs `portfolio.write` on a writable account.
 */
@Injectable({ providedIn: 'root' })
export class CategoriesStore {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);
  private readonly portfolio = inject(PortfolioStore);

  private readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));
  private readonly res = httpResource<CategoryDto[]>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/categories`) : undefined;
  });

  /** In display order. */
  readonly categories = computed(() =>
    (this.res.hasValue() ? this.res.value() : []).slice().sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label, 'it')),
  );
  readonly loaded = computed(() => this.res.hasValue());
  readonly loading = computed(() => this.res.isLoading() && !this.res.hasValue());
  readonly error = computed(() => this.res.error() ?? null);
  readonly canWrite = computed(() => this.session.can('portfolio.write'));

  /** Open positions per category id. */
  readonly positionCounts = computed(() => {
    const counts = new Map<string, number>();
    for (const h of this.portfolio.holdings()) {
      if (!h.closedAt) counts.set(h.categoryId, (counts.get(h.categoryId) ?? 0) + 1);
    }
    return counts;
  });

  reload(): void {
    this.res.reload();
  }

  private path(suffix = ''): string {
    const id = this.accountId();
    if (!id) throw new Error('No active account');
    return `/accounts/${id}/categories${suffix}`;
  }

  private changed(): void {
    this.res.reload();
    this.portfolio.reload();
  }

  /** Adds a category at the end; the key is derived from the name. Without a role the server infers it. */
  async create(label: string, color: string, role?: CategoryRole): Promise<CategoryDto> {
    const taken = new Set(this.categories().map((c) => c.key));
    const sort = this.categories().reduce((max, c) => Math.max(max, c.sort + 1), 0);
    const body = { label: label.trim(), color, sort, ...(role ? { role } : {}) };
    let created: CategoryDto;
    try {
      created = await this.client.post<CategoryDto>(this.path(), { ...body, key: freeKey(label, taken) });
    } catch (err) {
      // Someone else used the key meanwhile: try once more with a numbered one.
      if (!(err instanceof ApiError && err.status === 409)) throw err;
      taken.add(freeKey(label, taken));
      created = await this.client.post<CategoryDto>(this.path(), { ...body, key: freeKey(label, taken) });
    }
    this.changed();
    return created;
  }

  async update(id: string, changes: { label?: string; color?: string; role?: CategoryRole }): Promise<CategoryDto> {
    const updated = await this.client.patch<CategoryDto>(this.path(`/${id}`), {
      ...(changes.label !== undefined ? { label: changes.label.trim() } : {}),
      ...(changes.color !== undefined ? { color: changes.color } : {}),
      ...(changes.role !== undefined ? { role: changes.role } : {}),
    });
    this.changed();
    return updated;
  }

  /** Moves a category one place up (`-1`) or down (`1`), renumbering the order where needed. */
  async move(id: string, step: -1 | 1): Promise<void> {
    const list = this.categories().slice();
    const from = list.findIndex((c) => c.id === id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    const patches = list
      .map((c, sort) => ({ c, sort }))
      .filter(({ c, sort }) => c.sort !== sort)
      .map(({ c, sort }) => this.client.patch<CategoryDto>(this.path(`/${c.id}`), { sort }));
    try {
      await Promise.all(patches);
    } finally {
      this.changed();
    }
  }

  /**
   * Moves the open positions of a category to another one (`PATCH /holdings/{id}`), so the first can be deleted.
   * Returns how many were moved.
   */
  async movePositions(fromId: string, toId: string): Promise<number> {
    const account = this.accountId();
    if (!account) throw new Error('No active account');
    const ids = this.portfolio
      .holdings()
      .filter((h) => h.categoryId === fromId && !h.closedAt)
      .map((h) => h.id);
    try {
      for (const id of ids) await this.client.patch(`/accounts/${account}/holdings/${id}`, { categoryId: toId });
    } finally {
      this.portfolio.reload();
    }
    return ids.length;
  }

  /**
   * Plan versions (any status, archived too) that give the category a target or an item: while one exists the server
   * refuses to delete it. Returns "v3 · Crescita 2026" titles.
   */
  async plansUsing(categoryId: string): Promise<string[]> {
    const account = this.accountId();
    if (!account) return [];
    const plans = await this.client.get<{ id: string; number: number; name: string }[]>(`/accounts/${account}/plans`);
    const details = await Promise.all(
      plans.map((p) =>
        this.client.get<{
          targets: { categoryId: string; targetPct: number | null }[];
          items: { categoryId: string | null }[];
        }>(`/accounts/${account}/plans/${p.id}`),
      ),
    );
    return plans
      .filter((_, i) => {
        const d = details[i];
        return (
          d.targets.some((t) => t.categoryId === categoryId && t.targetPct !== null) ||
          d.items.some((it) => it.categoryId === categoryId)
        );
      })
      .map((p) => `v${p.number} · ${p.name}`);
  }

  /** `DELETE`: refused with 409 while a position (even a closed one) or a plan uses the category. */
  async remove(id: string): Promise<void> {
    await this.client.delete(this.path(`/${id}`));
    this.changed();
  }
}
