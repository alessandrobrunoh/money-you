import { httpResource } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { api } from '../../../../core/api/api-client';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { PricePipe, formatPercent } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SearchBar } from '../../../../shared/ui/search-bar/search-bar';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { wizardState } from '../../../../shared/ui/step-indicator/wizard';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { CategoryTile, CategoryTiles } from '../../components/category-tiles/category-tiles';
import {
  INSTRUMENT_TYPES,
  InstrumentType,
  LOW_TER,
  RESULT_SHAPES,
  TYPE_TO_KIND,
  instrumentCaption,
  instrumentType,
  isUcits,
} from '../../data/instruments';
import { InstrumentDto } from '../../data/positions.dto';

type TypeFilter = InstrumentType | 'all';
type Attribute = 'acc' | 'ucits' | 'lowTer' | 'dist';

/** Typing pause before the catalogue is queried. */
const DEBOUNCE_MS = 250;
const MAX_RESULTS = 100;

interface ResultRow {
  instrument: InstrumentDto;
  caption: string;
  price: number | null;
  terText: string;
  terTone: 'success' | 'warning' | 'variant';
}

interface ResultSection {
  type: InstrumentType;
  title: string;
  icon: string;
  rows: ResultRow[];
}

/** 3.5 Cerca strumento — live search of the instrument catalogue (`GET /instruments`) with type / attribute chips. */
@Component({
  selector: 'mu-instrument-search-page',
  imports: [
    RouterLink,
    PricePipe,
    Button,
    TopAppBar,
    Page,
    SearchBar,
    ChipSet,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    CategoryTiles,
  ],
  templateUrl: './instrument-search-page.html',
  styleUrl: './instrument-search-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InstrumentSearchPage {
  private readonly searchBar = viewChild.required(SearchBar);
  private readonly store = inject(PortfolioStore);
  /** Opening the form from here makes it step 2 of the "new position" wizard. */
  protected readonly wizard = wizardState('position');

  constructor() {
    // the screen opens ready to type, as in the mockup (focused search field)
    afterNextRender(() => this.searchBar().focus());
    effect((onCleanup) => {
      const q = this.query();
      const timer = setTimeout(() => this.debouncedQuery.set(q), DEBOUNCE_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  // Opens empty, with no hidden filter: the user decides what to narrow.
  protected readonly query = signal('');
  protected readonly type = signal<TypeFilter>('all');
  protected readonly attributes = signal<readonly Attribute[]>([]);

  /** Instruments already held in this account, shown first while the field is empty. */
  protected readonly owned = computed<ResultRow[]>(() => {
    const seen = new Set<string>();
    const rows: ResultRow[] = [];
    for (const h of this.store.holdings()) {
      const i = h.instrument;
      if (!i || seen.has(i.id)) continue;
      seen.add(i.id);
      rows.push({
        instrument: { id: i.id, name: i.name, ticker: i.ticker, isin: i.isin, kind: i.kind } as InstrumentDto,
        caption: [i.isin ?? i.ticker, h.platform?.name].filter(Boolean).join(' · '),
        price: h.price,
        terText: '',
        terTone: 'variant',
      });
    }
    return rows;
  });
  /** Any filter is on: offer to clear them all at once. */
  protected readonly filtered = computed(() => this.type() !== 'all' || this.attributes().length > 0);
  /** Only on the untouched screen: once a filter is on, the filtered catalogue comes first. */
  protected readonly showOwned = computed(() => !this.query().trim() && !this.filtered() && this.owned().length > 0);

  protected clearFilters(): void {
    this.type.set('all');
    this.attributes.set([]);
  }

  private readonly debouncedQuery = signal(this.query());

  private readonly results = httpResource<InstrumentDto[]>(() => {
    const type = this.type();
    const kind = type === 'all' ? undefined : TYPE_TO_KIND[type];
    return {
      url: api('/instruments'),
      params: { q: this.debouncedQuery().trim(), limit: MAX_RESULTS, ...(kind ? { kind } : {}) },
    };
  });

  /** Last results, kept while the next query loads so the list does not flicker. */
  private readonly found = linkedSignal<InstrumentDto[] | undefined, InstrumentDto[] | null>({
    source: () => (this.results.hasValue() ? this.results.value() : undefined),
    computation: (value, previous) => value ?? previous?.value ?? null,
  });

  protected readonly typeOptions: ChipOption<TypeFilter>[] = INSTRUMENT_TYPES.map(({ value, label }) => ({ value, label }));
  protected readonly attributeOptions: ChipOption<Attribute>[] = [
    { value: 'acc', label: 'Accumulo' },
    { value: 'ucits', label: 'UCITS' },
    { value: 'lowTer', label: 'TER < 0,25%' },
    { value: 'dist', label: 'Distribuzione' },
  ];

  protected readonly shapes = RESULT_SHAPES;

  protected readonly tiles: CategoryTile[] = [
    { type: 'crypto', title: 'Crypto', text: 'Layer 1 · Layer 2 · Stablecoin · DeFi · Staking', icon: 'currency_bitcoin', shape: 'cookie', tone: 'warning' },
    { type: 'bond', title: 'Obbligazioni', text: 'BOT · BTP · BTP Valore · CCT · Bund · Corporate', icon: 'account_balance', shape: 'square', tone: 'secondary' },
    { type: 'etp', title: 'ETP', text: 'ETC oro e materie prime · ETN · ETP crypto', icon: 'diamond', shape: 'flower', tone: 'tertiary' },
    { type: 'other', title: 'Altro', text: 'Fondi · Certificati · Polizze · Immobili · Liquidità', icon: 'category', shape: 'gem', tone: 'success' },
  ];

  /** Server results narrowed by the type chip ("Altro" spans several kinds) and the ETF attributes. */
  private readonly matches = computed(() => {
    const type = this.type();
    const attrs = this.attributes();
    const policies = (['acc', 'dist'] as const).filter((p) => attrs.includes(p));
    return (this.found() ?? []).filter((i) => {
      if (type !== 'all' && instrumentType(i.kind) !== type) return false;
      // Fund attributes: they only make sense for ETFs, so any of them leaves the other kinds out.
      if (attrs.length && i.kind !== 'etf') return false;
      if (policies.length && (!i.distribution || !policies.includes(i.distribution))) return false;
      if (attrs.includes('ucits') && !isUcits(i)) return false;
      if (attrs.includes('lowTer') && !(i.terPct !== null && i.terPct < LOW_TER)) return false;
      return true;
    });
  });

  /** `false` until the first answer arrives: the empty state waits for it. */
  protected readonly loaded = computed(() => this.found() !== null);

  protected readonly count = computed(() => this.matches().length);

  protected readonly sections = computed<ResultSection[]>(() => {
    const lowTer = this.attributes().includes('lowTer');
    return INSTRUMENT_TYPES.filter((t) => t.value !== 'all')
      .map((t) => ({
        type: t.value as InstrumentType,
        title: t.section,
        icon: t.icon,
        rows: this.matches()
          .filter((i) => instrumentType(i.kind) === t.value)
          .map((i) => this.toRow(i, lowTer)),
      }))
      .filter((s) => s.rows.length > 0);
  });

  private toRow(i: InstrumentDto, lowTer: boolean): ResultRow {
    const terText = i.terPct === null ? '' : `TER ${formatPercent(i.terPct, { decimals: 2 })}`;
    const terTone = i.terPct === null || !lowTer ? 'variant' : i.terPct <= LOW_TER ? 'success' : 'warning';
    return { instrument: i, caption: instrumentCaption(i), price: i.quote?.price ?? null, terText, terTone };
  }

  protected countLabel(n: number): string {
    return n === 1 ? '1 risultato' : `${n} risultati`;
  }

  protected pickCategory(type: InstrumentType): void {
    this.type.set(type);
    this.query.set('');
  }
}
