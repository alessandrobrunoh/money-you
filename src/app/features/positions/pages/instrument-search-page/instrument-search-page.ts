import { afterNextRender, ChangeDetectionStrategy, Component, computed, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EuroPipe, formatPercent } from '../../../../shared/format';
import { ChipOption, ChipSet } from '../../../../shared/ui/chip/chip-set';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SearchBar } from '../../../../shared/ui/search-bar/search-bar';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { CategoryTile, CategoryTiles } from '../../components/category-tiles/category-tiles';
import {
  INSTRUMENT_TYPES,
  INSTRUMENTS,
  Instrument,
  InstrumentType,
  LOW_TER,
  RESULT_SHAPES,
  instrumentCaption,
} from '../../data/instruments.mock';

type TypeFilter = InstrumentType | 'all';
type Attribute = 'acc' | 'ucits' | 'lowTer' | 'dist';

interface ResultRow {
  instrument: Instrument;
  caption: string;
  terText: string;
  terTone: 'success' | 'warning' | 'variant';
}

interface ResultSection {
  type: InstrumentType;
  title: string;
  icon: string;
  rows: ResultRow[];
}

/** 3.5 Cerca strumento — live search of the instrument catalogue with type / attribute chips. */
@Component({
  selector: 'mu-instrument-search-page',
  imports: [
    RouterLink,
    EuroPipe,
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

  constructor() {
    // the screen opens ready to type, as in the mockup (focused search field)
    afterNextRender(() => this.searchBar().focus());
  }

  protected readonly query = signal('msci world');
  protected readonly type = signal<TypeFilter>('etf');
  protected readonly attributes = signal<readonly Attribute[]>(['acc', 'ucits', 'lowTer']);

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

  private readonly matches = computed(() => {
    const tokens = this.query().toLocaleLowerCase('it').split(/\s+/).filter(Boolean);
    const type = this.type();
    const attrs = this.attributes();
    const policies = (['acc', 'dist'] as const).filter((p) => attrs.includes(p));
    return INSTRUMENTS.filter((i) => {
      if (type !== 'all' && i.type !== type) return false;
      const haystack = `${i.name} ${i.isin} ${i.ticker} ${i.keywords}`.toLocaleLowerCase('it');
      if (!tokens.every((t) => haystack.includes(t))) return false;
      // ETF attributes: distribution policy (either selected one) and UCITS
      if (i.type === 'etf') {
        if (policies.length && !policies.includes(i.policy!)) return false;
        if (attrs.includes('ucits') && !i.ucits) return false;
      }
      return true;
    });
  });

  protected readonly count = computed(() => this.matches().length);

  protected readonly sections = computed<ResultSection[]>(() => {
    const lowTer = this.attributes().includes('lowTer');
    return INSTRUMENT_TYPES.filter((t) => t.value !== 'all')
      .map((t) => ({
        type: t.value as InstrumentType,
        title: t.section,
        icon: t.icon,
        rows: this.matches()
          .filter((i) => i.type === t.value)
          .map((i) => this.toRow(i, lowTer)),
      }))
      .filter((s) => s.rows.length > 0);
  });

  private toRow(i: Instrument, lowTer: boolean): ResultRow {
    const terText = i.ter === undefined ? '' : `TER ${formatPercent(i.ter, { decimals: 2 })}`;
    const terTone = i.ter === undefined || !lowTer ? 'variant' : i.ter <= LOW_TER ? 'success' : 'warning';
    return { instrument: i, caption: instrumentCaption(i), terText, terTone };
  }

  protected countLabel(n: number): string {
    return n === 1 ? '1 risultato' : `${n} risultati`;
  }

  protected pickCategory(type: InstrumentType): void {
    this.type.set(type);
    this.query.set('');
  }
}
