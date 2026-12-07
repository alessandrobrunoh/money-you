import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SearchBar } from '../../../../shared/ui/search-bar/search-bar';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { PlatformSheet } from '../../components/platform-sheet/platform-sheet';
import {
  CATALOG_FILTERS,
  CATALOG_SECTIONS,
  CatalogFilter,
  KIND_LABEL,
  METHOD_LABEL,
  PlatformMark,
  platformMark,
} from '../../data/platforms';
import { PositionsApi } from '../../data/positions-api';
import { PlatformDto } from '../../data/positions.dto';

/** An institution of the "Scegli piattaforma" catalogue (3.2). */
interface CatalogPlatform {
  platform: PlatformDto;
  id: string;
  name: string;
  /** Subtitle: integration type ("Import CSV", "API sola lettura"). */
  detail: string;
  mark: PlatformMark;
  connected: boolean;
}

interface VisibleSection {
  id: string;
  title: string;
  items: CatalogPlatform[];
}

/** 3.2 Scegli piattaforma — searchable, filterable catalogue of institutions. */
@Component({
  selector: 'mu-platform-picker-page',
  imports: [
    RouterLink,
    TopAppBar,
    Page,
    SearchBar,
    ChipSet,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    Badge,
    Callout,
    PlatformAvatar,
    PlatformSheet,
    BottomSheet,
    Button,
    IconButton,
    Menu,
  ],
  templateUrl: './platform-picker-page.html',
  styleUrl: './platform-picker-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformPickerPage {
  private readonly positions = inject(PositionsApi);
  private readonly router = inject(Router);
  private readonly snackbar = inject(Snackbar);

  protected readonly query = signal('');
  protected readonly filter = signal<CatalogFilter>('all');
  protected readonly canWrite = this.positions.canWrite;
  /** Add, rename, delete platforms of your own (not minors or external viewers). */
  protected readonly canManage = this.positions.canManagePlatforms;

  protected readonly filterOptions: ChipOption<CatalogFilter>[] = CATALOG_FILTERS.map(({ value, label }) => ({
    value,
    label,
  }));

  /** The whole catalogue with the account's connection state. */
  private readonly catalog = computed<CatalogPlatform[]>(() => {
    const active = new Map(this.positions.activeConnections().map((c) => [c.platformId, c]));
    return this.positions.platforms().map((p) => {
      const connection = active.get(p.id);
      const detail = connection
        ? `${KIND_LABEL[p.kind]} · ${METHOD_LABEL[connection.method]}`
        : p.custom
          ? `${KIND_LABEL[p.kind]} · aggiunta da te`
          : (p.integrationMethods ?? [])
              .slice(0, 2)
              .map((m) => METHOD_LABEL[m])
              .join(' · ');
      return { platform: p, id: p.id, name: p.name, detail, mark: platformMark(p), connected: !!connection };
    });
  });

  /** Catalogue entries matching the search text and the kind chip. */
  private readonly matches = computed(() => {
    const q = this.query().trim().toLocaleLowerCase('it');
    const kinds = CATALOG_FILTERS.find((f) => f.value === this.filter())?.kinds ?? [];
    return this.catalog().filter(
      (p) =>
        (kinds.length === 0 || kinds.includes(p.platform.kind)) &&
        (!q || `${p.name} ${p.detail}`.toLocaleLowerCase('it').includes(q)),
    );
  });

  protected readonly connected = computed(() => this.matches().filter((p) => p.connected));

  /** Standard catalogue, by kind (the platforms you added have their own section). */
  protected readonly sections = computed<VisibleSection[]>(() =>
    CATALOG_SECTIONS.map((s) => ({
      id: s.id,
      title: s.title,
      items: this.matches().filter((p) => !p.connected && !p.platform.custom && s.kinds.includes(p.platform.kind)),
    })).filter((s) => s.items.length > 0),
  );

  /** "Le tue piattaforme": added by the user, not connected. */
  protected readonly custom = computed(() => this.matches().filter((p) => !p.connected && p.platform.custom));
  protected readonly hasCustom = computed(() => this.positions.platforms().some((p) => p.custom));

  protected readonly empty = computed(() => this.positions.platformsLoaded() && this.matches().length === 0);
  protected readonly loading = computed(() => !this.positions.platformsLoaded());

  protected readonly busy = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  /** Confirmation after adding, renaming or deleting a platform. */
  protected readonly notice = signal<string | null>(null);

  /* ───────── platforms of your own ───────── */
  protected readonly customMenu: MenuItem<'edit' | 'delete'>[] = [
    { value: 'edit', label: 'Rinomina o cambia tipo', icon: 'edit' },
    { value: 'delete', label: 'Elimina', icon: 'delete', danger: true },
  ];
  protected readonly sheetOpen = signal(false);
  protected readonly editing = signal<PlatformDto | null>(null);

  protected add(): void {
    this.editing.set(null);
    this.notice.set(null);
    this.sheetOpen.set(true);
  }

  protected onCustomMenu(action: 'edit' | 'delete', p: CatalogPlatform): void {
    this.notice.set(null);
    if (action === 'edit') {
      this.editing.set(p.platform);
      this.sheetOpen.set(true);
    } else {
      this.deleting.set(p.platform);
      this.deleteError.set(null);
      this.deleteOpen.set(true);
    }
  }

  /** After adding: say what to do next (the sheet's snackbar only confirms). */
  protected onSaved(p: PlatformDto): void {
    if (!this.editing()) {
      this.notice.set(`${p.name} è tra le tue piattaforme: collegala qui, oppure sceglila quando registri una posizione.`);
    }
  }

  protected readonly deleteOpen = signal(false);
  protected readonly deleting = signal<PlatformDto | null>(null);
  protected readonly deleteBusy = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  protected async confirmDelete(): Promise<void> {
    const p = this.deleting();
    if (!p || this.deleteBusy()) return;
    this.deleteBusy.set(true);
    this.deleteError.set(null);
    try {
      await this.positions.deletePlatform(p.id);
      this.deleteOpen.set(false);
      this.snackbar.show(`${p.name} eliminata`);
    } catch (err) {
      // 409 says what still uses it ("… è ancora usata da 1 collegamento e 1 posizione"): shown as is.
      this.deleteError.set(errorMessage(err));
    } finally {
      this.deleteBusy.set(false);
    }
  }

  /** Records the connection (no credentials in v1) and goes back to 3.1. */
  protected async connect(p: CatalogPlatform): Promise<void> {
    if (this.busy()) return;
    this.busy.set(p.id);
    this.error.set(null);
    try {
      await this.positions.connect(p.platform);
      this.router.navigate(['/connections']);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }
}
