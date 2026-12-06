import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Badge } from '../../../../shared/ui/badge/badge';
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
  CatalogPlatform,
  PLATFORM_CATALOG,
} from '../../data/platforms.mock';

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
    PlatformAvatar,
  ],
  templateUrl: './platform-picker-page.html',
  styleUrl: './platform-picker-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformPickerPage {
  protected readonly query = signal('');
  protected readonly filter = signal<CatalogFilter>('all');

  protected readonly filterOptions: ChipOption<CatalogFilter>[] = CATALOG_FILTERS.map(({ value, label }) => ({
    value,
    label,
  }));

  /** Catalogue entries matching the search text and the kind chip. */
  private readonly matches = computed(() => {
    const q = this.query().trim().toLocaleLowerCase('it');
    const kinds = CATALOG_FILTERS.find((f) => f.value === this.filter())?.kinds ?? [];
    return PLATFORM_CATALOG.filter(
      (p) =>
        (kinds.length === 0 || kinds.includes(p.kind)) &&
        (!q || `${p.name} ${p.detail}`.toLocaleLowerCase('it').includes(q)),
    );
  });

  protected readonly connected = computed(() => this.matches().filter((p) => p.connected));

  protected readonly sections = computed<VisibleSection[]>(() =>
    CATALOG_SECTIONS.map((s) => ({
      id: s.id,
      title: s.title,
      items: this.matches().filter((p) => !p.connected && s.kinds.includes(p.kind)),
    })).filter((s) => s.items.length > 0),
  );

  protected readonly empty = computed(() => this.matches().length === 0);
}
