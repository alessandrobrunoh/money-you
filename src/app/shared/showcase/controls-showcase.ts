import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { formatEuro } from '../format/format';
import { Button } from '../ui/button/button';
import { IconButton } from '../ui/icon-button/icon-button';
import { SplitButton } from '../ui/split-button/split-button';
import { Fab } from '../ui/fab/fab';
import { Chip } from '../ui/chip/chip';
import { ChipSet, ChipOption } from '../ui/chip/chip-set';
import { ButtonGroup, ButtonGroupOption } from '../ui/button-group/button-group';
import { Switch } from '../ui/switch/switch';
import { Checkbox } from '../ui/checkbox/checkbox';
import { Radio } from '../ui/radio/radio';
import { RadioGroup } from '../ui/radio/radio-group';
import { RadioCard } from '../ui/radio/radio-card';
import { TextField } from '../ui/text-field/text-field';
import { SearchBar } from '../ui/search-bar/search-bar';
import { Slider } from '../ui/slider/slider';
import { CodeInput } from '../ui/code-input/code-input';
import { PinPad } from '../ui/pin-pad/pin-pad';
import { PinDots } from '../ui/pin-dots/pin-dots';
import { Feedback, FeedbackValue } from '../ui/feedback/feedback';
import { PromptField } from '../ui/prompt-field/prompt-field';
import { Select } from '../ui/select/select';
import { MenuItem } from '../ui/menu/menu';
import { IconPicker, IconPickerOption } from '../ui/icon-picker/icon-picker';
import { Icon } from '../ui/icon/icon';

/** Live catalogue of the interactive controls (route `/ui#controls`). */
@Component({
  selector: 'mu-controls-showcase',
  imports: [
    Button,
    IconButton,
    SplitButton,
    Fab,
    Chip,
    ChipSet,
    ButtonGroup,
    Switch,
    Checkbox,
    Radio,
    RadioGroup,
    RadioCard,
    TextField,
    SearchBar,
    Slider,
    CodeInput,
    PinPad,
    PinDots,
    Feedback,
    PromptField,
    Select,
    IconPicker,
    Icon,
  ],
  template: `
    <h2 class="mu-title-l">Controlli</h2>
    <p class="mu-body-s mu-text-variant intro">Tutti interattivi. API in <code>src/app/shared/docs/controls.md</code>.</p>

    <!-- Buttons -->
    <h3 class="mu-title-m">Button · <code>button[mu-button]</code></h3>
    <div class="demo stack">
      <button mu-button size="l" full (click)="log('Continua')">Continua</button>
      <button mu-button="tonal" size="m" full icon="key">Usa chiave di sicurezza</button>
      <div class="row">
        <button mu-button="outlined" size="m" class="grow">Modifica</button>
        <button mu-button size="m" class="grow" icon="add">Nuovo acquisto</button>
      </div>
      <button mu-button="danger" size="m" full icon="crisis_alert">Telefono rubato? Disconnetti tutto</button>
      <div class="row wrap">
        <button mu-button icon="link">Collega</button>
        <button mu-button="tonal" icon="upload_file">Importa</button>
        <button mu-button="tertiary">Annulla</button>
        <button mu-button="outlined">Rimuovi</button>
        <button mu-button="text">Ignora</button>
        <button mu-button="elevated" icon="add">Nuovo</button>
        <button mu-button="text" trailingIcon="arrow_forward">Dettaglio</button>
        <button mu-button size="xs">Xs</button>
        <button mu-button disabled>Disabilitato</button>
      </div>
    </div>

    <!-- Icon buttons -->
    <h3 class="mu-title-m">Icon button · <code>button[mu-icon-button]</code></h3>
    <div class="demo row wrap center">
      <button mu-icon-button icon="arrow_back" label="Indietro"></button>
      <button mu-icon-button icon="notifications" label="Notifiche"></button>
      <button mu-icon-button icon="star" label="Preferito" toggle [(selected)]="fav"></button>
      <button mu-icon-button="filled" icon="arrow_upward" [size]="44" label="Invia"></button>
      <button mu-icon-button="tonal" icon="mic" [size]="36" label="Detta"></button>
      <button mu-icon-button="outlined" icon="thumb_up" [size]="40" label="Utile"></button>
      <button mu-icon-button="tonal" icon="bookmark" [size]="32" label="Salva" toggle></button>
      <span class="tint"><button mu-icon-button="glass" icon="edit" [size]="36" label="Modifica"></button></span>
      <span class="mu-body-s mu-text-variant">preferito: {{ fav() }}</span>
    </div>

    <!-- Split button -->
    <h3 class="mu-title-m">Split button · <code>mu-split-button</code></h3>
    <div class="demo row wrap center">
      <mu-split-button
        label="Apri il piano"
        icon="event_available"
        [items]="planActions"
        (primaryClick)="log('Apri il piano')"
        (itemSelect)="log('menu: ' + $event.label)"
      />
      <mu-split-button label="Esporta" variant="tonal" size="s" (menuClick)="log('menu click')" />
    </div>

    <!-- FAB -->
    <h3 class="mu-title-m">FAB · <code>button[mu-fab]</code></h3>
    <div class="demo row wrap center">
      <button mu-fab icon="add" aria-label="Aggiungi"></button>
      <button mu-fab icon="add" label="Nuovo piano" [collapsed]="fabCollapsed()"></button>
      <button mu-fab="secondary" icon="chat" label="Chiedi"></button>
      <button mu-fab="tertiary" size="s" icon="edit" aria-label="Modifica"></button>
      <button mu-fab="surface" icon="alarm" label="Nuova sveglia"></button>
      <button mu-button="text" size="xs" (click)="fabCollapsed.set(!fabCollapsed())">collapsed: {{ fabCollapsed() }}</button>
      <button mu-button="text" size="xs" (click)="fabFloating.set(!fabFloating())">flottante: {{ fabFloating() }}</button>
    </div>
    @if (fabFloating()) {
      <button mu-fab icon="add" label="Aggiungi" float="bottom" (click)="fabFloating.set(false)"></button>
    }
    <p class="mu-body-s mu-text-variant">
      <code>float="above-nav"</code> la fissa in basso a destra della cornice, 16px sopra la barra di navigazione.
    </p>

    <!-- Chips -->
    <h3 class="mu-title-m">Chip · <code>button[mu-chip]</code> + <code>mu-chip-set</code></h3>
    <div class="demo stack">
      <mu-chip-set label="Tipo" bleed [options]="kinds" [(value)]="kind" />
      <mu-chip-set label="Filtri" multiple [options]="filters" [(values)]="activeFilters" />
      <span class="mu-body-s mu-text-variant">tipo: {{ kind() }} · filtri: {{ activeFilters().join(', ') || '—' }}</span>
      <mu-chip-set label="Suggerimenti">
        <button mu-chip icon="stars">Sono troppo esposto?</button>
        <button mu-chip icon="stars">Riassunto del mese</button>
        <button mu-chip icon="stars">MacBook?</button>
      </mu-chip-set>
      <div class="row wrap tint pad">
        <button mu-chip tone="surface" icon="memory">Semiconduttori</button>
        <button mu-chip="filter" tone="surface" [(selected)]="onlyEtf">Solo ETF</button>
        @for (t of tags(); track t) {
          <button mu-chip="input" tone="surface" (remove)="removeTag(t)">{{ t }}</button>
        }
      </div>
      <div class="row wrap">
        <mu-select label="Periodo" [options]="periods" [(value)]="period" />
        <mu-select label="Anno" [options]="years" [(value)]="year" />
        <span class="mu-body-s mu-text-variant">{{ period() }} · {{ year() }}</span>
      </div>
    </div>

    <!-- Button group -->
    <h3 class="mu-title-m">Button group · <code>mu-button-group</code></h3>
    <div class="demo stack">
      <div class="card">
        <span class="mu-title-m">Blocca l'app dopo</span>
        <mu-button-group label="Blocca l'app dopo" [options]="lockOptions" [(value)]="lockAfter" />
      </div>
      <mu-button-group label="Periodo" size="s" [check]="false" [options]="ranges" [(value)]="range" />
      <mu-button-group label="Operazione" [options]="operations" [(value)]="operation" />
      <div class="card tinted">
        <mu-button-group tone="glass" size="s" label="Modalità" [options]="modes" [(value)]="mode" />
      </div>
      <span class="mu-body-s mu-text-variant">{{ lockAfter() }} · {{ range() }} · {{ operation() }} · {{ mode() }}</span>
    </div>

    <!-- Selection controls -->
    <h3 class="mu-title-m">Switch · Checkbox · Radio</h3>
    <div class="demo stack">
      <div class="list">
        <div class="item">
          <span class="grow" id="sc-hide">Nascondi importi</span>
          <mu-switch [(checked)]="hide" labelledby="sc-hide" />
        </div>
        <div class="item">
          <span class="grow" id="sc-off">Disconnetti dopo 14 giorni</span>
          <mu-switch [(checked)]="disconnect" labelledby="sc-off" />
        </div>
        <div class="item">
          <span class="grow" id="sc-ter">TER ETF</span>
          <mu-checkbox [(checked)]="ter" labelledby="sc-ter" />
        </div>
        <div class="item">
          <span class="grow">Disabilitato</span>
          <mu-switch [checked]="true" disabled label="Disabilitato" />
        </div>
      </div>
      <mu-checkbox [(checked)]="remember">Non chiedere più su questo telefono</mu-checkbox>
      <mu-radio-group label="Conto" [(value)]="account">
        <mu-radio option="personal">Personale</mu-radio>
        <mu-radio option="joint">Cointestato</mu-radio>
        <mu-radio option="kid">Conto Ethan</mu-radio>
      </mu-radio-group>
      <span class="mu-body-s mu-text-variant">
        hide {{ hide() }} · off {{ disconnect() }} · ter {{ ter() }} · ricorda {{ remember() }} · conto {{ account() }}
      </span>
    </div>

    <!-- Radio cards -->
    <h3 class="mu-title-m">Radio card · <code>mu-radio-group</code> + <code>mu-radio-card</code></h3>
    <div class="demo stack">
      <mu-radio-group label="Dove gira il modello" appearance="cards" [(value)]="aiMode">
        <mu-radio-card option="device" headline="Sul dispositivo" description="Più lento, nessun dato esce dal telefono">
          <span leading class="lead-shape"><mu-icon name="smartphone" [size]="22" /></span>
        </mu-radio-card>
        <mu-radio-card option="anon" headline="Cloud anonimizzato" description="Invia solo % e nomi asset, mai importi o piattaforme">
          <span leading class="lead-shape"><mu-icon name="shield_person" [size]="22" /></span>
        </mu-radio-card>
        <mu-radio-card option="full" headline="Cloud completo" description="Risposte più precise, invia anche gli importi">
          <span leading class="lead-shape"><mu-icon name="cloud" [size]="22" /></span>
        </mu-radio-card>
      </mu-radio-group>
      <mu-radio-group label="Per chi è questo conto?" appearance="connected" [(value)]="accountKind">
        <mu-radio-card option="me" headline="Solo per me" description="Il tuo patrimonio personale" />
        <mu-radio-card option="joint" headline="Cointestato" description="Con il partner, quote e permessi" />
        <mu-radio-card option="kid" headline="Per un figlio" description="Tu gestisci, passa a lui a 18 anni" />
      </mu-radio-group>
      <mu-radio-group label="Ruolo" appearance="tiles" [(value)]="role">
        <mu-radio-card option="owner" icon="handshake" headline="Co-titolare" description="Stessi poteri, quote condivise" />
        <mu-radio-card option="deposit" icon="add_card" headline="Può versare" description="Aggiunge soldi, non preleva" />
        <mu-radio-card option="read" icon="visibility" headline="Sola lettura" description="Vede saldi e report" />
        <mu-radio-card option="tutor" icon="shield_person" headline="Tutore" description="Gestisce per un minore" />
      </mu-radio-group>
    </div>

    <!-- Text fields -->
    <h3 class="mu-title-m">Text field · <code>mu-text-field</code></h3>
    <div class="demo stack">
      <mu-text-field label="Email" type="email" autocomplete="email" leadingIcon="mail" [(value)]="email" />
      <mu-text-field label="Password principale" type="password" autocomplete="current-password" leadingIcon="lock" [(value)]="password" />
      <div class="row">
        <mu-text-field class="grow" label="Quantità" inputmode="decimal" suffix="pz" [(value)]="qty" />
        <mu-text-field class="grow" label="Prezzo" inputmode="decimal" suffix="€" [(value)]="price" />
      </div>
      <div class="row">
        <mu-text-field class="grow" label="Entro" trailingIcon="calendar_month" trailingAction trailingLabel="Scegli data" [(value)]="due" />
        <mu-text-field class="grow" label="Capitale di partenza" strong [(value)]="capital" />
      </div>
      <mu-text-field label="Nome" placeholder="Es. Giappone 2027" supportingText="Visibile solo a te" [(value)]="goalName" />
      <mu-text-field label="Importo" inputmode="decimal" [error]="amountError()" [(value)]="amount" />
      <mu-text-field label="Note" multiline [rows]="2" [(value)]="notes" />
    </div>

    <!-- Search -->
    <h3 class="mu-title-m">Search bar · <code>mu-search-bar</code></h3>
    <div class="demo stack">
      <mu-search-bar placeholder="Cerca banca, broker, exchange…" [(value)]="search1" />
      <mu-search-bar label="ISIN, ticker o nome" [(value)]="search2" (search)="log('cerca: ' + $event)" />
    </div>

    <!-- Prompt -->
    <h3 class="mu-title-m">Prompt field · <code>mu-prompt-field</code></h3>
    <div class="demo stack">
      <mu-prompt-field layout="box" label="Descrivila a parole" keepOnSend [(value)]="prompt" (send)="log('prompt: ' + $event)" />
      <mu-prompt-field layout="bar" placeholder="Chiedi all'agente…" (send)="log('chat: ' + $event)" />
    </div>

    <!-- Slider -->
    <h3 class="mu-title-m">Slider · <code>mu-slider</code></h3>
    <div class="demo stack">
      <div class="card">
        <div class="row center">
          <span class="mu-title-m grow">Accantonamento mensile</span>
          <span class="big">{{ euro(monthly()) }}</span>
        </div>
        <mu-slider label="Accantonamento mensile" [max]="500" [step]="10" [format]="euro" [labels]="['€ 0', '€ 250', '€ 500']" [(value)]="monthly" />
      </div>
      <mu-slider label="Cuscinetto in mesi" compact [max]="12" stops="steps" [format]="months" [(value)]="buffer" />
    </div>

    <!-- Code / PIN -->
    <h3 class="mu-title-m">Code input · PIN</h3>
    <div class="demo stack">
      <mu-code-input label="Codice dell'app authenticator" [error]="codeError()" [(value)]="code" (complete)="onCode($event)" />
      <span class="mu-body-s mu-text-variant">codice: {{ code() || '—' }} (prova 000000 per l'errore)</span>
      <div class="pin">
        <mu-pin-dots [length]="6" [filled]="pin().length" [error]="pinError()" />
        <mu-pin-pad [(value)]="pin" [maxLength]="6" (complete)="onPin($event)" (biometric)="log('impronta')" />
      </div>
    </div>

    <!-- Others -->
    <h3 class="mu-title-m">Icon picker · Feedback</h3>
    <div class="demo stack">
      <mu-icon-picker label="Icona" [options]="goalIcons" [(value)]="goalIcon" />
      <mu-feedback label="Ti è stato utile?" [(value)]="vote" />
      <mu-feedback label="Ti è stato utile?" variant="tonal" [(value)]="vote2" />
    </div>

    <p class="log mu-body-s" aria-live="polite">Ultima azione: {{ lastAction() }}</p>
  `,
  styles: `
    :host {
      display: block;
    }
    h3 {
      margin: 28px 0 12px;
    }
    code {
      font-size: 12px;
      color: var(--mu-primary);
    }
    .intro {
      margin-top: 4px;
    }
    .demo {
      display: flex;
    }
    .stack {
      flex-direction: column;
      gap: 12px;
    }
    .row {
      display: flex;
      gap: 8px;
    }
    .wrap {
      flex-wrap: wrap;
    }
    .center {
      align-items: center;
    }
    .grow {
      flex: 1 1 0;
      min-width: 0;
    }
    .card {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 20px;
      border-radius: var(--mu-radius-xxl);
      background: var(--mu-surface-container-low);
    }
    .tinted,
    .tint {
      background: var(--mu-primary-container);
      border-radius: var(--mu-radius-l);
    }
    .tint.pad {
      padding: 12px;
    }
    span.tint {
      display: inline-flex;
      padding: 6px;
    }
    .list {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .item {
      display: flex;
      align-items: center;
      gap: 14px;
      min-height: 56px;
      padding: 8px 16px;
      background: var(--mu-surface-container-low);
      border-radius: 4px;
      font-size: 16px;
      &:first-child {
        border-radius: 20px 20px 4px 4px;
      }
      &:last-child {
        border-radius: 4px 4px 20px 20px;
      }
    }
    .lead-shape {
      width: 44px;
      height: 44px;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 13px;
      background: var(--mu-secondary-container);
      color: var(--mu-on-secondary-container);
    }
    .big {
      font-size: 24px;
      font-weight: 700;
      color: var(--mu-primary);
    }
    .pin {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      mu-pin-pad {
        align-self: stretch;
      }
    }
    .log {
      margin-top: 24px;
      padding: 10px 16px;
      border-radius: var(--mu-radius-full);
      background: var(--mu-inverse-surface);
      color: var(--mu-inverse-on-surface);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ControlsShowcase {
  protected readonly lastAction = signal('—');
  protected readonly fav = signal(false);
  protected readonly fabCollapsed = signal(false);
  protected readonly fabFloating = signal(false);

  protected readonly planActions: MenuItem[] = [
    { value: 'edit', label: 'Modifica il piano', icon: 'edit' },
    { value: 'dup', label: 'Duplica come bozza', icon: 'content_copy' },
    { value: 'del', label: 'Archivia', icon: 'archive', danger: true },
  ];

  protected readonly kinds: ChipOption[] = [
    { value: 'all', label: 'Tutti' },
    { value: 'broker', label: 'Broker' },
    { value: 'bank', label: 'Banche' },
    { value: 'exchange', label: 'Exchange' },
    { value: 'wallet', label: 'Wallet' },
    { value: 'pension', label: 'Fondi pensione' },
  ];
  protected readonly kind = signal('all');
  protected readonly filters: ChipOption[] = [
    { value: 'acc', label: 'Accumulo' },
    { value: 'ucits', label: 'UCITS' },
    { value: 'ter', label: 'TER < 0,25%' },
  ];
  protected readonly activeFilters = signal<readonly string[]>(['acc']);
  protected readonly onlyEtf = signal(false);
  protected readonly tags = signal(['FTSE All-World', 'Bitcoin']);
  protected readonly periods: MenuItem[] = [
    { value: 'today', label: 'Oggi' },
    { value: 'week', label: 'Settimana' },
    { value: 'month', label: 'Mese' },
  ];
  protected readonly period = signal('today');
  protected readonly years: MenuItem[] = [
    { value: '2026', label: '2026' },
    { value: '2025', label: '2025' },
    { value: '2024', label: '2024' },
  ];
  protected readonly year = signal('2025');

  protected readonly lockOptions: ButtonGroupOption[] = [
    { value: '0', label: 'Subito' },
    { value: '30s', label: '30 s' },
    { value: '2m', label: '2 min' },
    { value: '5m', label: '5 min' },
  ];
  protected readonly lockAfter = signal('30s');
  protected readonly ranges: ButtonGroupOption[] = ['1G', '1S', '1M', '3M', '1A', '5A'].map((v) => ({ value: v, label: v }));
  protected readonly range = signal('1M');
  protected readonly operations: ButtonGroupOption[] = [
    { value: 'buy', label: 'Acquisto' },
    { value: 'sell', label: 'Vendita' },
    { value: 'pac', label: 'PAC' },
    { value: 'gift', label: 'Regalo' },
  ];
  protected readonly operation = signal('buy');
  protected readonly modes: ButtonGroupOption[] = [
    { value: 'buy', label: 'Solo acquisti' },
    { value: 'sell', label: 'Anche vendite' },
  ];
  protected readonly mode = signal('buy');

  protected readonly hide = signal(true);
  protected readonly disconnect = signal(false);
  protected readonly ter = signal(true);
  protected readonly remember = signal(true);
  protected readonly account = signal('personal');
  protected readonly aiMode = signal('anon');
  protected readonly accountKind = signal('joint');
  protected readonly role = signal('owner');

  protected readonly email = signal('papa@email.it');
  protected readonly password = signal('correct-horse');
  protected readonly qty = signal('12,5');
  protected readonly price = signal('104,62');
  protected readonly due = signal('ago 2027');
  protected readonly capital = signal('€ 12.480');
  protected readonly goalName = signal('');
  protected readonly amount = signal('abc');
  protected readonly notes = signal('');
  protected amountError(): string | null {
    return /^[0-9.,\s€]*$/.test(this.amount()) ? null : 'Inserisci un importo valido';
  }

  protected readonly search1 = signal('');
  protected readonly search2 = signal('msci world');
  protected readonly prompt = signal(
    'Se esce una notizia importante su un ETF che ho, leggila e dimmi in 3 righe se cambia qualcosa per il mio piano.',
  );

  protected readonly monthly = signal(180);
  protected readonly buffer = signal(6);
  protected readonly euro = (v: number) => formatEuro(v, { reveal: true });
  protected readonly months = (v: number) => `${v} mesi`;

  protected readonly code = signal('48291');
  protected readonly codeError = signal(false);
  protected readonly pin = signal('123');
  protected readonly pinError = signal(false);

  protected readonly goalIcons: IconPickerOption[] = [
    { value: 'travel', icon: 'flight', label: 'Viaggio' },
    { value: 'home', icon: 'home', label: 'Casa' },
    { value: 'car', icon: 'directions_car', label: 'Auto' },
    { value: 'school', icon: 'school', label: 'Studio' },
    { value: 'tech', icon: 'laptop_mac', label: 'Tecnologia' },
    { value: 'gift', icon: 'redeem', label: 'Regalo' },
  ];
  protected readonly goalIcon = signal('travel');
  protected readonly vote = signal<FeedbackValue>(null);
  protected readonly vote2 = signal<FeedbackValue>('up');

  protected log(action: string): void {
    this.lastAction.set(action);
  }

  protected removeTag(tag: string): void {
    this.tags.update((list) => list.filter((t) => t !== tag));
    this.log('rimosso ' + tag);
  }

  protected onCode(code: string): void {
    this.codeError.set(code === '000000');
    this.log('codice completo ' + code);
  }

  protected onPin(pin: string): void {
    const wrong = pin !== '123456';
    this.pinError.set(wrong);
    this.log(wrong ? 'PIN errato (prova 123456)' : 'PIN corretto');
    setTimeout(() => {
      this.pin.set('');
      this.pinError.set(false);
    }, 600);
  }
}
