import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Callout } from '../../../../shared/ui/callout/callout';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SearchBar } from '../../../../shared/ui/search-bar/search-bar';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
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
  ],
  templateUrl: './platform-picker-page.html',
  styleUrl: './platform-picker-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformPickerPage {
  private readonly positions = inject(PositionsApi);
  private readonly router = inject(Router);

  protected readonly query = signal('');
  protected readonly filter = signal<CatalogFilter>('all');
  protected readonly canWrite = this.positions.canWrite;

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
        : p.integrationMethods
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

  protected readonly sections = computed<VisibleSection[]>(() =>
    CATALOG_SECTIONS.map((s) => ({
      id: s.id,
      title: s.title,
      items: this.matches().filter((p) => !p.connected && s.kinds.includes(p.platform.kind)),
    })).filter((s) => s.items.length > 0),
  );

  protected readonly empty = computed(() => this.positions.platformsLoaded() && this.matches().length === 0);

  protected readonly busy = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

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
