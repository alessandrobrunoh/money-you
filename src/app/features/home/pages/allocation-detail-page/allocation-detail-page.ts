import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { AssetCategory, CategoryId } from '../../../../core/models/finance';
import { ChartSegment, DonutChart, ProgressBar } from '../../../../shared/charts';
import { formatEuro, formatPercent, formatPoints, FORMAT_PIPES, maskAmount } from '../../../../shared/format';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { AllocationDetailApi } from '../../data/allocation-detail';
import { SuggestionDto } from '../../data/home.dto';
import { SuggestionsApi, appliedLabel, applyLabel } from '../../data/suggestions-api';

const EMPTY_CATEGORY: AssetCategory = {
  id: '',
  categoryId: '',
  label: '',
  color: 'var(--mu-outline)',
  value: 0,
  actualPct: 0,
  targetPct: 0,
  positions: 0,
};

/** 2.2 Dettaglio allocazione — one asset category: weight vs target, positions, costs, other categories. */
@Component({
  selector: 'mu-allocation-detail-page',
  imports: [
    Badge,
    Button,
    Callout,
    Card,
    ChipSet,
    DonutChart,
    FORMAT_PIPES,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Menu,
    Page,
    ProgressBar,
    RouterLink,
    SectionHeader,
    StatGrid,
    StatTile,
    StrongAuthSheet,
    TopAppBar,
  ],
  providers: [AllocationDetailApi, SuggestionsApi],
  templateUrl: './allocation-detail-page.html',
  styleUrl: './allocation-detail-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AllocationDetailPage {
  private readonly portfolio = inject(PortfolioStore);
  private readonly api = inject(AllocationDetailApi);
  private readonly suggestions = inject(SuggestionsApi);
  private readonly router = inject(Router);

  /** Route param `:category`: the category key (`liquidita`, `etf-core`… or one the user created). */
  readonly category = input<string>('');

  protected readonly cat = computed<AssetCategory>(
    () => this.portfolio.category(this.category()) ?? this.portfolio.categories()[0] ?? EMPTY_CATEGORY,
  );
  protected readonly detail = computed(() => this.api.detail(this.cat().id, this.cat().label, this.cat().value));

  protected readonly chips = computed<ChipOption<CategoryId>[]>(() =>
    this.portfolio.categories().map((c) => ({ value: c.id, label: c.label })),
  );

  protected readonly menuItems: MenuItem<string>[] = [
    { value: '/home/categories', label: 'Gestisci categorie', icon: 'category' },
    { value: '/plans/targets', label: 'Modifica target', icon: 'tune' },
    { value: '/plans/rebalance', label: 'Ribilancia', icon: 'balance' },
    { value: '/positions', label: 'Tutte le posizioni', icon: 'account_balance_wallet' },
  ];

  /** Target value in euro (floor, as in the mockup: 37,6% of € 12.480,35 → € 4.692). */
  protected readonly targetValue = computed(() =>
    Math.floor((this.portfolio.totalValue() * this.cat().targetPct) / 100),
  );
  protected readonly gap = computed(() => this.cat().value - this.targetValue());
  protected readonly driftPts = computed(() => round1(this.cat().actualPct - this.cat().targetPct));

  protected readonly gapLabel = computed(() => {
    const g = this.gap();
    if (g === 0) return 'in target';
    return g < 0 ? `mancano ${formatEuro(-g)}` : `in eccesso ${formatEuro(g)}`;
  });

  /** Scale of the "Attuale vs target" bar: 20% headroom above the larger of actual / target. */
  protected readonly compareMax = computed(() => Math.max(1, Math.round(Math.max(this.cat().actualPct, this.cat().targetPct) * 1.2)));

  protected readonly segments = computed<ChartSegment[]>(() =>
    this.detail().positions.map((p) => ({ value: p.weightPct, color: p.color, label: p.name })),
  );

  protected readonly costsTotal = computed(() => this.detail().costs.reduce((s, c) => s + c.amount, 0));
  protected readonly net = computed(() => round2(this.detail().grossIncome - this.costsTotal()));
  protected readonly netPct = computed(() => (this.cat().value > 0 ? (this.net() / this.cat().value) * 100 : 0));

  private readonly offTarget = computed(() => new Set(this.portfolio.outOfTarget().map((c) => c.id)));

  protected readonly others = computed(() =>
    this.portfolio
      .categories()
      .filter((c) => c.id !== this.cat().id)
      .map((c) => {
        const d = round1(c.actualPct - c.targetPct);
        return {
          id: c.id,
          label: c.label,
          color: c.color,
          supporting: `${formatPercent(c.actualPct)} · ${formatEuro(c.value)}`,
          delta: formatPoints(d),
          off: this.offTarget().has(c.id),
        };
      }),
  );

  // ----- Agent banner -----
  /** Suggestions applied on this visit, by category: they keep showing as done after the list reloads. */
  private readonly applied = signal<ReadonlyMap<string, SuggestionDto>>(new Map());
  protected readonly isApplied = computed(() => this.applied().has(this.cat().id));
  private readonly suggestion = computed(() => this.applied().get(this.cat().id) ?? this.suggestions.forCategory(this.cat().id));

  protected readonly banner = computed(() => {
    const s = this.suggestion();
    if (s) {
      return {
        // written by the server ("Versa 294 € in VWCE…"): mask its amounts with "Nascondi importi"
        text: maskAmount(s.title),
        action: this.suggestions.canApply(s) ? applyLabel(s.kind) : undefined,
        doneLabel: appliedLabel(s.kind),
      };
    }
    const c = this.cat();
    const d = this.driftPts();
    const pts = formatPoints(d);
    if (this.offTarget().has(c.id)) {
      return {
        text: `${c.label} ${d > 0 ? 'sopra' : 'sotto'} il target (${pts}): ${d > 0 ? 'rallenta gli acquisti' : 'aumenta i prossimi versamenti'} o apri Ribilancia.`,
      };
    }
    return { text: `${c.label} entro la tolleranza (${pts}): nessuna azione necessaria questo mese.` };
  });

  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly auth = viewChild.required(StrongAuthSheet);

  constructor() {
    // Keep the selected chip visible when the page opens on a category at the end of the row.
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterRenderEffect(() => {
      this.cat();
      host.nativeElement
        .querySelector('mu-chip-set [aria-checked="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  protected selectCategory(id: CategoryId): void {
    if (id !== this.cat().id) {
      this.error.set('');
      void this.router.navigate(['/home/allocation', id], { replaceUrl: true });
    }
  }

  protected async applySuggestion(): Promise<void> {
    if (this.busy()) return;
    this.error.set('');
    this.busy.set(true);
    try {
      await this.apply();
    } catch (err) {
      if (err instanceof ApiError && err.needsStrongAuth) void this.auth().ask().then((ok) => (ok ? this.retryApply() : undefined));
      else this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** After the password sheet: retry once. */
  protected async retryApply(): Promise<void> {
    this.busy.set(true);
    try {
      await this.apply();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private async apply(): Promise<void> {
    const s = this.suggestion();
    const key = this.cat().id;
    if (!s || this.applied().has(key)) return;
    const res = await this.suggestions.apply(s);
    this.applied.update((m) => new Map(m).set(key, s));
    // Like Home (2.1): nothing is executed by the server, so open the screen where the change is completed,
    // unless the suggestion was already carried out (added to this month's plan).
    if (s.kind !== 'add_to_monthly_run') void this.router.navigateByUrl(res.nextStep.link);
  }

  protected openMenuItem(item: MenuItem<string>): void {
    void this.router.navigateByUrl(item.value);
  }
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
