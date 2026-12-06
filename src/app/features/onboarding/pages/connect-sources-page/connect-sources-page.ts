import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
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
import { OnboardingApi } from '../../data/onboarding-api';
import { DataSource, FEATURED_SLUGS, toSource } from '../../data/onboarding-sources';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

const matches = (s: DataSource, q: string) => normalize(`${s.name} ${s.kind}`).includes(q);

/**
 * 1.3 Collega — second setup step. Featured platforms (Kraken, Revolut, Trade Republic) and the catalog search come
 * from `GET /platforms`; "Collega" / "Importa" creates a connection on the active account (no credentials: v1
 * only records which platform feeds the account), the badge removes it. "Continua" and "Salta" go to `/home`.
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
  private readonly api = inject(OnboardingApi);
  private readonly session = inject(SessionService);

  protected readonly query = signal('');
  protected readonly sources = signal<DataSource[]>([]);
  /** Platform id → connection id on the active account. */
  protected readonly linked = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly busyId = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly canWrite = computed(() => this.session.can('portfolio.write'));

  private readonly q = computed(() => normalize(this.query()));
  protected readonly featured = computed(() =>
    FEATURED_SLUGS.map((slug) => this.sources().find((s) => s.slug === slug))
      .filter((s): s is DataSource => !!s && matches(s, this.q())),
  );
  protected readonly catalogue = computed(() =>
    this.q() ? this.sources().filter((s) => !FEATURED_SLUGS.includes(s.slug) && matches(s, this.q())) : [],
  );
  protected readonly linkedCount = computed(() => this.linked().size);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    const accountId = this.session.activeAccountId();
    try {
      const [platforms, connections] = await Promise.all([
        this.api.platforms(),
        accountId ? this.api.connections(accountId) : Promise.resolve([]),
      ]);
      this.sources.set(platforms.map(toSource));
      this.linked.set(new Map(connections.map((c) => [c.platformId, c.id])));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected isLinked(id: string): boolean {
    return this.linked().has(id);
  }

  protected async toggle(source: DataSource): Promise<void> {
    const accountId = this.session.activeAccountId();
    if (!accountId || this.busyId() || !this.canWrite()) return;
    this.busyId.set(source.id);
    this.error.set(null);
    try {
      const existing = this.linked().get(source.id);
      const next = new Map(this.linked());
      if (existing) {
        await this.api.disconnect(accountId, existing);
        next.delete(source.id);
      } else {
        const connection = await this.api.connect(accountId, source);
        next.set(source.id, connection.id);
      }
      this.linked.set(next);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busyId.set(null);
    }
  }
}
