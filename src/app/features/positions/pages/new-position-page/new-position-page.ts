import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ProgressBar } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { KeyValue } from '../../../../shared/ui/key-value/key-value';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { PlatformAvatar } from '../../components/platform-avatar/platform-avatar';
import { INSTRUMENTS, findInstrument } from '../../data/instruments.mock';
import { parseItNumber, toFieldText } from '../../data/parse-number';
import { PlatformMark } from '../../data/platforms.mock';

type Operation = 'buy' | 'sell' | 'pac' | 'gift';

interface Venue {
  id: string;
  name: string;
  detail: string;
  mark: PlatformMark;
}

const VENUES: readonly Venue[] = [
  { id: 'scalable', name: 'Scalable Capital', detail: 'Conto titoli · Piano PRIME+', mark: { initials: 'S', shape: 'square', tone: 'inverse' } },
  { id: 'trade-republic', name: 'Trade Republic', detail: 'Conto titoli · Deposito', mark: { initials: 'T', shape: 'flower', tone: 'primary', filled: true } },
  { id: 'kraken', name: 'Kraken', detail: 'Exchange · Spot', mark: { initials: 'K', shape: 'cookie', tone: 'tertiary', filled: true } },
  { id: 'revolut', name: 'Revolut', detail: 'Conto · Investimenti', mark: { initials: 'R', shape: 'square', tone: 'inverse' } },
];

/** Italian stamp duty on financial products, yearly. */
const STAMP_DUTY = 0.002;
/** Italian financial transaction tax on Italian shares. */
const TOBIN_TAX = 0.001;

const TYPE_LABELS: Record<string, string> = {
  etf: 'ETF',
  etp: 'ETC/ETP',
  stock: 'Azione',
  crypto: 'Crypto',
  bond: 'Obbligazione',
  other: 'Altro',
};

/** 3.6 Nuova posizione — last step: operation details and the computed cost of the trade. */
@Component({
  selector: 'mu-new-position-page',
  imports: [
    TopAppBar,
    Page,
    ProgressBar,
    Card,
    Media,
    Avatar,
    Callout,
    List,
    ListItem,
    ListIcon,
    Menu,
    PlatformAvatar,
    ButtonGroup,
    TextField,
    SectionHeader,
    KeyValue,
    BottomActions,
    Button,
  ],
  templateUrl: './new-position-page.html',
  styleUrl: './new-position-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewPositionPage {
  private readonly router = inject(Router);

  /** Query param `?instrument=<id>` from 3.5 / 3.4. */
  readonly instrumentId = input<string | undefined>(undefined, { alias: 'instrument' });

  protected readonly instrument = computed(() => findInstrument(this.instrumentId()) ?? INSTRUMENTS[0]);

  protected readonly caption = computed(() => {
    const i = this.instrument();
    const policy = i.policy ? (i.policy === 'acc' ? 'Acc' : 'Dist') : null;
    return [TYPE_LABELS[i.type], i.isin !== '—' ? i.isin : i.ticker, policy, i.currency].filter(Boolean).join(' · ');
  });

  /* ───────── venue ───────── */
  protected readonly venueId = linkedSignal(() => (this.instrument().type === 'crypto' ? 'kraken' : 'scalable'));
  protected readonly venue = computed(() => VENUES.find((v) => v.id === this.venueId()) ?? VENUES[0]);
  protected readonly venueItems: MenuItem<string>[] = VENUES.map((v) => ({ value: v.id, label: v.name, meta: v.detail }));

  /* ───────── operation + fields ───────── */
  protected readonly operation = signal<Operation>('buy');
  protected readonly operationOptions: ButtonGroupOption<Operation>[] = [
    { value: 'buy', label: 'Acquisto' },
    { value: 'sell', label: 'Vendita' },
    { value: 'pac', label: 'PAC' },
    { value: 'gift', label: 'Regalo' },
  ];

  protected readonly quantity = signal('12,5');
  protected readonly price = linkedSignal(() => toFieldText(this.instrument().price));
  protected readonly date = signal('03/12/26');
  protected readonly commission = signal('0,99');

  private readonly qty = computed(() => parseItNumber(this.quantity()));
  private readonly unitPrice = computed(() => parseItNumber(this.price()));
  private readonly fee = computed(() => {
    const v = parseItNumber(this.commission());
    return Number.isNaN(v) ? 0 : v;
  });

  protected readonly qtyError = computed(() => (this.quantity() && !(this.qty() > 0) ? 'Quantità non valida' : null));
  protected readonly priceError = computed(() => (this.price() && !(this.unitPrice() > 0) ? 'Prezzo non valido' : null));
  protected readonly feeError = computed(() =>
    this.commission() && Number.isNaN(parseItNumber(this.commission())) ? 'Importo non valido' : null,
  );
  protected readonly dateError = computed(() =>
    /^\d{2}\/\d{2}\/\d{2}(\d{2})?$/.test(this.date().trim()) ? null : 'Usa il formato gg/mm/aa',
  );

  protected readonly valid = computed(
    () => this.qty() > 0 && this.unitPrice() > 0 && !this.feeError() && !this.dateError(),
  );

  private readonly gross = computed(() => (this.qty() > 0 && this.unitPrice() > 0 ? this.qty() * this.unitPrice() : 0));

  /* ───────── taxes ───────── */
  protected readonly stampDuty = computed(() => this.gross() * STAMP_DUTY);

  protected readonly capitalGains = computed(() => {
    const i = this.instrument();
    if (i.type === 'bond') return { rate: '12,5% · titoli di Stato', value: 'dal broker' };
    if (i.type === 'crypto') return { rate: '33% · regime dichiarativo', value: 'in dichiarazione' };
    return { rate: '26% · regime amministrato', value: 'dal broker' };
  });

  protected readonly tobin = computed(() => {
    const i = this.instrument();
    if (i.type === 'stock' && i.isin.startsWith('IT')) {
      return { note: '0,10% sulle azioni italiane', amount: this.operation() === 'gift' ? 0 : this.gross() * TOBIN_TAX };
    }
    const note = i.type === 'etf' ? 'Non applicata agli ETF' : 'Non applicata a questo strumento';
    return { note, amount: 0 };
  });

  protected readonly totalLabel = computed(
    () => ({ buy: 'Totale investito', pac: 'Totale investito', sell: 'Totale incassato', gift: 'Valore ricevuto' })[this.operation()],
  );

  protected readonly total = computed(() => {
    const op = this.operation();
    if (op === 'gift') return this.gross();
    if (op === 'sell') return this.gross() - this.fee() - this.tobin().amount;
    return this.gross() + this.fee() + this.tobin().amount;
  });

  protected readonly totalText = computed(() => formatEuro(this.total(), { decimals: 2 }));
  protected readonly stampText = computed(() => formatEuro(this.stampDuty(), { decimals: 2 }));
  protected readonly tobinText = computed(() => formatEuro(this.tobin().amount, { decimals: 2 }));

  protected save(): void {
    if (!this.valid()) return;
    this.router.navigate(['/positions']);
  }
}
