import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SearchBar } from '../../../../shared/ui/search-bar/search-bar';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { OnboardingSourceCard } from '../../components/onboarding-source-card/onboarding-source-card';
import { CATALOGUE_SOURCES, DataSource, FEATURED_SOURCES } from '../../data/onboarding-sources.mock';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

const matches = (s: DataSource, q: string) => normalize(`${s.name} ${s.kind}`).includes(q);

/**
 * 1.3 Collega — featured platforms (Kraken, Revolut, Trade Republic) with Collega / Importa,
 * search over the catalogue, "Continua" → `/login`.
 */
@Component({
  selector: 'mu-connect-sources-page',
  imports: [
    Avatar,
    Badge,
    BottomActions,
    Button,
    Callout,
    List,
    ListItem,
    OnboardingSourceCard,
    Page,
    RouterLink,
    SearchBar,
    SectionHeader,
    TopAppBar,
  ],
  templateUrl: './connect-sources-page.html',
  styleUrl: './connect-sources-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectSourcesPage {
  protected readonly query = signal('');
  protected readonly linked = signal<ReadonlySet<string>>(new Set());

  private readonly q = computed(() => normalize(this.query()));
  protected readonly featured = computed(() => FEATURED_SOURCES.filter((s) => matches(s, this.q())));
  protected readonly catalogue = computed(() =>
    this.q() ? CATALOGUE_SOURCES.filter((s) => matches(s, this.q())) : [],
  );
  protected readonly linkedCount = computed(() => this.linked().size);

  protected isLinked(id: string): boolean {
    return this.linked().has(id);
  }

  protected toggle(id: string): void {
    this.linked.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
}
