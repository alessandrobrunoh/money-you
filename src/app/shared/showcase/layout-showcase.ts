import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Amount } from '../ui/amount/amount';
import { Avatar } from '../ui/avatar/avatar';
import { Badge } from '../ui/badge/badge';
import { BottomActions } from '../ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../ui/bottom-sheet/bottom-sheet';
import { Button } from '../ui/button/button';
import { Callout } from '../ui/callout/callout';
import { Card } from '../ui/card/card';
import { Divider } from '../ui/divider/divider';
import { Icon } from '../ui/icon/icon';
import { IconButton } from '../ui/icon-button/icon-button';
import { KeyValue } from '../ui/key-value/key-value';
import { List } from '../ui/list/list';
import { ListIcon } from '../ui/list/list-icon';
import { ListItem } from '../ui/list/list-item';
import { Media } from '../ui/media/media';
import { Page } from '../ui/page/page';
import { ScrollRow } from '../ui/scroll-row/scroll-row';
import { SectionHeader } from '../ui/section-header/section-header';
import { Shape } from '../ui/shape/shape';
import { ShapeName } from '../ui/shape/shape-paths';
import { StatGrid } from '../ui/stat-tile/stat-grid';
import { StatTile } from '../ui/stat-tile/stat-tile';
import { TabItem, Tabs } from '../ui/tabs/tabs';
import { TopAppBar } from '../ui/top-app-bar/top-app-bar';
import { MuTone } from '../ui/tone/tone';
import {
  EuroPipe,
  formatDay,
  formatEuro,
  formatFieldDate,
  formatInputAmount,
  formatNumber,
  formatPercent,
  formatPoints,
  formatPrice,
  parseFieldDate,
  PercentPipe,
  PointsPipe,
} from '../format';

interface FormatCase {
  expr: string;
  actual: string;
  expected: string;
}

const nb = (s: string) => s.replace(/ /g, ' ');

/** Live catalogue of the layout, surface and formatting components (route `/ui#layout`). */
@Component({
  selector: 'mu-layout-showcase',
  imports: [
    RouterLink,
    Amount,
    Avatar,
    Badge,
    BottomActions,
    BottomSheet,
    Button,
    Callout,
    Card,
    Divider,
    Icon,
    IconButton,
    KeyValue,
    List,
    ListIcon,
    ListItem,
    Media,
    Page,
    ScrollRow,
    SectionHeader,
    Shape,
    StatGrid,
    StatTile,
    Tabs,
    TopAppBar,
    EuroPipe,
    PercentPipe,
    PointsPipe,
  ],
  template: `
    <h2 class="mu-title-l">Layout e superfici</h2>
    <p class="intro mu-body-s mu-text-variant">Documentazione: src/app/shared/docs/layout.md</p>

    <!-- ───────── Top app bar ───────── -->
    <h3 class="demo-title">mu-top-app-bar</h3>
    <div class="frame">
      <mu-top-app-bar title="Allocazione" [sticky]="false" [handleLeading]="false">
        <button mu-icon-button icon="more_vert" label="Altre opzioni"></button>
      </mu-top-app-bar>
    </div>
    <div class="frame">
      <mu-top-app-bar title="Nuova posizione" leading="close" [sticky]="false" [handleLeading]="false" />
    </div>
    <div class="frame">
      <mu-top-app-bar variant="large" title="Collegamenti" subtitle="3 piattaforme collegate" [handleLeading]="false" />
    </div>
    <div class="frame">
      <mu-top-app-bar
        variant="large"
        titleSize="m"
        eyebrow="PASSO 1 DI 3"
        title="Come dividi i soldi ogni mese?"
        [handleLeading]="false"
      />
    </div>
    <div class="frame">
      <mu-top-app-bar variant="large" leading="none" title="Posizioni" subtitle="Aggiornato 2 giorni fa">
        <button mu-icon-button icon="search" label="Cerca"></button>
        <button mu-icon-button icon="sync" label="Aggiorna"></button>
      </mu-top-app-bar>
    </div>
    <div class="frame">
      <mu-top-app-bar leading="none" [sticky]="false">
        <span start class="account-chip">
          <mu-avatar initials="P" shape="cookie" tone="tertiary" [size]="32" />
          <span class="mu-title-s">Personale</span>
          <mu-icon name="arrow_drop_down" [size]="20" />
        </span>
        <button mu-icon-button icon="visibility_off" label="Nascondi importi"></button>
        <button mu-icon-button icon="notifications" label="Notifiche"></button>
      </mu-top-app-bar>
    </div>
    <div class="frame">
      <mu-top-app-bar title="Bozza v4" leading="close" [sticky]="false" [handleLeading]="false">
        <button mu-icon-button icon="more_vert" label="Altre opzioni"></button>
        <div below class="below-demo">
          <span class="mu-label-m mu-text-primary">Passo 2 di 3 · cosa compri ogni mese</span>
          <span class="fake-progress"></span>
        </div>
      </mu-top-app-bar>
    </div>

    <!-- ───────── Tabs ───────── -->
    <h3 class="demo-title">mu-tabs</h3>
    <div class="frame">
      <mu-tabs [tabs]="tabs" [(selected)]="activeTab" ariaLabel="Sezioni agente" />
      <p class="mu-body-s mu-text-variant tab-panel">Selezionato: {{ activeTab() }}</p>
    </div>

    <!-- ───────── Page + section header ───────── -->
    <h3 class="demo-title">mu-page · mu-section-header</h3>
    <div class="frame">
      <mu-page [gap]="14">
        <mu-section-header title="Allocazione" action="Dettaglio" actionLink="/home/allocazione" />
        <mu-section-header title="I tuoi conti" action="Famiglia € 29.840" (actionClick)="noop()" />
        <mu-section-header title="Posizioni in liquidità" count="3" />
        <mu-section-header title="Costi e tasse della categoria" subtitle="all'anno" />
        <mu-section-header title="Kraken" trailing="€ 786,40">
          <mu-avatar leading initials="K" shape="cookie" tone="tertiary" filled [size]="32" />
        </mu-section-header>
        <mu-section-header title="Automazioni">
          <button trailing mu-button="tonal" icon="add">Nuova</button>
        </mu-section-header>
        <mu-section-header variant="label" title="I MIEI CONTI" />
      </mu-page>
    </div>

    <!-- ───────── Cards ───────── -->
    <h3 class="demo-title">mu-card</h3>
    <div class="stack">
      <mu-card tone="primary" [radius]="36" [padding]="22">
        <div class="hero-row">
          <div class="hero-text">
            <span class="mu-title-s">Patrimonio</span>
            <mu-amount [value]="12480.35" decimals="split" />
            <mu-badge tone="glass" icon="trending_up" [radius]="12">€ 312 questo mese</mu-badge>
          </div>
          <mu-shape shape="cookie" [size]="84" color="var(--mu-primary)" contentColor="var(--mu-on-primary)">
            <span class="mu-headline-s">94</span>
            <span class="mu-label-s">aderenza</span>
          </mu-shape>
        </div>
      </mu-card>

      <a mu-card tone="tertiary" direction="row" align="center" routerLink="/ui">
        <mu-media title="Report del mattino pronto" subtitle="2 notizie rilevanti · prossimo giro 18:30">
          <mu-list-icon leading icon="stars" shape="burst" tone="tertiary" filled [size]="48" [iconSize]="24" />
          <mu-icon trailing name="arrow_forward" />
        </mu-media>
      </a>

      <mu-card [radius]="32">
        <mu-media title="Kraken" subtitle="Chiave API · sola lettura" titleSize="m">
          <mu-avatar leading initials="K" shape="cookie" tone="primary" filled [size]="52" />
          <mu-badge trailing tone="success" icon="sync">4 min fa</mu-badge>
        </mu-media>
        <mu-list surface="lowest" [radius]="16">
          <mu-list-item headline="Vedere saldi e storico" headlineStyle="dense">
            <mu-list-icon leading icon="check" tone="success" [size]="28" />
          </mu-list-item>
          <mu-list-item headline="Fare ordini" headlineStyle="dense">
            <mu-list-icon leading icon="close" tone="error" [size]="28" />
          </mu-list-item>
          <mu-list-item headline="Prelevare fondi" headlineStyle="dense">
            <mu-list-icon leading icon="close" tone="error" [size]="28" />
          </mu-list-item>
        </mu-list>
        <mu-callout tone="success" variant="plain" icon="verified_user">Verificato: la chiave non può muovere soldi</mu-callout>
      </mu-card>

      <mu-card tone="success" soft [radius]="32">
        <mu-media title="Fondo emergenza" subtitle="6 mesi di spese" titleSize="l">
          <mu-list-icon leading icon="health_and_safety" shape="cookie" tone="success" filled [size]="56" [iconSize]="28" />
          <span trailing class="pct mu-text-success">100%</span>
        </mu-media>
        <mu-key-value label="€ 7.200 di € 7.200">
          <mu-badge value tone="success" filled>Raggiunto</mu-badge>
        </mu-key-value>
      </mu-card>

      <div class="tone-grid">
        @for (t of cardTones; track t) {
          <mu-card [tone]="t" [radius]="24" [padding]="16" [gap]="4">
            <span class="mu-label-m">{{ t }}</span>
            <span class="mu-body-s">Testo</span>
          </mu-card>
        }
      </div>
    </div>

    <!-- ───────── Lists ───────── -->
    <h3 class="demo-title">mu-list · mu-list-item</h3>
    <div class="stack">
      <mu-list>
        <mu-list-item headline="Conto deposito Illimity" supporting="vincolato 12 mesi · 3,25%" [value]="3000 | euro" valueSub="64,8%">
          <mu-list-icon leading icon="lock" shape="cookie" color="var(--mu-primary)" />
          <span class="fake-bar"></span>
        </mu-list-item>
        <mu-list-item headline="Conto corrente Fineco" supporting="fondo emergenze" value="€ 1.200" valueSub="25,9%">
          <mu-list-icon leading icon="account_balance" shape="square" color="var(--mu-cat-cash)" />
        </mu-list-item>
        <mu-list-item headline="XEON · ETF monetario" supporting="Xtrackers €STR" value="€ 430" valueSub="9,3%">
          <mu-list-icon leading icon="show_chart" color="var(--mu-tertiary)" />
        </mu-list-item>
      </mu-list>

      <mu-list>
        <mu-list-item headline="Imposta di bollo" supporting="0,20% sul conto deposito" value="€ 6,00" [valueSub]="-0.13 | pct: { decimals: 2 }">
          <mu-list-icon leading icon="receipt_long" tone="warning" />
        </mu-list-item>
        <mu-list-item
          headline="Rendimento netto"
          supporting="dopo costi e tasse"
          tone="success"
          value="€ 65,78"
          valueSub="+1,42%"
          valueTone="success"
          valueSubTone="success"
        >
          <mu-list-icon leading icon="savings" tone="success" />
        </mu-list-item>
      </mu-list>

      <mu-list>
        @for (c of categories; track c.name) {
          <a mu-list-item routerLink="/ui" [headline]="c.name" [supporting]="c.sub" chevron>
            <mu-list-icon leading shape="bar" [color]="c.color" />
            <mu-badge trailing [tone]="c.delta > 1 || c.delta < -1 ? 'error' : 'neutral'">{{ c.delta | pts }}</mu-badge>
          </a>
        }
      </mu-list>

      <mu-list>
        <button mu-list-item headline="Blocco automatico" supporting="Dopo 1 min" chevron (click)="noop()">
          <mu-list-icon leading icon="timer" shape="flower" />
        </button>
        <button mu-list-item headline="Cambia PIN" chevron (click)="noop()">
          <mu-list-icon leading icon="password" shape="gem" />
        </button>
      </mu-list>

      <mu-list>
        <mu-list-item headline="Papà" headlineStyle="strong" supporting="Personale" value="€ 12.480" valueSub="41,8%">
          <mu-avatar leading initials="P" shape="cookie" color="var(--mu-primary-fixed-dim)" contentColor="var(--mu-on-surface)" />
        </mu-list-item>
        <mu-list-item headline="Report del mattino" supporting="Pianificata · 12 fonti · 41 s" value="07:00" valueSize="s" valueSub="Fatto" valueSubTone="success">
          <mu-list-icon leading icon="wb_sunny" shape="cookie" tone="success" />
        </mu-list-item>
        <mu-list-item tone="primary" headline="Personale" supporting="Fineco · Binance · Illimity" value="€ 12.480">
          <mu-avatar leading initials="M" shape="cookie" tone="primary" filled />
          <mu-icon trailing name="radio_button_checked" class="mu-text-primary" />
        </mu-list-item>
      </mu-list>

      <mu-list [gap]="4" [radius]="24" [innerRadius]="6">
        <mu-list-item headline="Solo per me" headlineStyle="strong" supporting="Il tuo patrimonio personale">
          <mu-list-icon leading icon="person" shape="cookie" [size]="44" />
        </mu-list-item>
        <mu-list-item headline="Cointestato" headlineStyle="strong" supporting="Con il partner, quote e permessi" tone="primary">
          <mu-list-icon leading icon="group" shape="cookie" tone="primary" filled [size]="44" />
        </mu-list-item>
      </mu-list>
    </div>

    <!-- ───────── list-icon / avatar / shape ───────── -->
    <h3 class="demo-title">mu-list-icon</h3>
    <div class="wrap">
      @for (t of iconTones; track t) {
        <mu-list-icon icon="bolt" [tone]="t" />
      }
      <mu-list-icon icon="flag" tone="success" filled />
      <mu-list-icon icon="lock" color="var(--mu-cat-crypto)" shape="leaf" />
      <mu-list-icon icon="event" tone="neutral" shape="pill" />
      <mu-list-icon tone="neutral"><span class="mu-title-s">₿</span></mu-list-icon>
      <mu-list-icon shape="bar" color="var(--mu-cat-thematic)" />
    </div>

    <h3 class="demo-title">mu-avatar</h3>
    <div class="wrap">
      <mu-avatar initials="P" shape="cookie" tone="primary" filled [size]="32" />
      <mu-avatar initials="PM" shape="square" />
      <mu-avatar initials="E" shape="flower" tone="tertiary" />
      <mu-avatar initials="C" shape="gem" tone="success" />
      <mu-avatar initials="R" shape="square" tone="inverse" [size]="52" />
      <mu-avatar initials="K" shape="cookie" tone="primary" filled [size]="52" />
      <mu-avatar initials="6" shape="flower" tone="success" filled [size]="80" />
      <mu-avatar initials="P" shape="cookie" tone="primary" filled [size]="104" label="Papà" />
    </div>

    <h3 class="demo-title">mu-shape</h3>
    <div class="wrap shapes">
      @for (s of shapes; track s) {
        <figure>
          <mu-shape [shape]="s" [size]="56"><mu-icon name="star" /></mu-shape>
          <figcaption class="mu-label-s mu-text-variant">{{ s }}</figcaption>
        </figure>
      }
    </div>
    <div class="wrap">
      <mu-shape shape="cookie" [size]="150" color="var(--mu-primary-container)" contentColor="var(--mu-primary)" spin>
        <mu-icon name="savings" [size]="56" />
      </mu-shape>
      <mu-shape shape="flower" [size]="120" color="var(--mu-tertiary-container)" contentColor="var(--mu-tertiary)">
        <mu-icon name="favorite" [size]="48" />
      </mu-shape>
    </div>

    <!-- ───────── Badges ───────── -->
    <h3 class="demo-title">mu-badge</h3>
    <div class="wrap">
      @for (t of badgeTones; track t) {
        <mu-badge [tone]="t">{{ t }}</mu-badge>
      }
    </div>
    <div class="wrap">
      @for (t of badgeTones; track t) {
        <mu-badge [tone]="t" filled>{{ t }}</mu-badge>
      }
    </div>
    <div class="wrap">
      <mu-badge tone="primary" filled icon="check_circle">ATTIVO</mu-badge>
      <mu-badge tone="success" icon="sync">4 min fa</mu-badge>
      <mu-badge tone="error" icon="trending_down" [radius]="10">−137,20 € · −1,24% oggi</mu-badge>
      <mu-badge tone="error" filled icon="priority_high" [radius]="10">ALTO</mu-badge>
      <mu-badge size="s" tone="secondary">Co-titolare</mu-badge>
      <mu-badge variant="count">3</mu-badge>
      <mu-badge variant="count">3 di 4 ok</mu-badge>
      <span class="glass-bg"><mu-badge tone="glass">BOZZA</mu-badge></span>
    </div>

    <!-- ───────── Callouts ───────── -->
    <h3 class="demo-title">mu-callout</h3>
    <div class="stack">
      <mu-callout icon="stars">
        Crypto sopra il target: l'agente propone una pausa sugli acquisti.
        <ng-container actions>
          <button mu-button="text">Ignora</button>
          <button mu-button>Applica pausa</button>
        </ng-container>
      </mu-callout>
      <mu-callout tone="secondary" icon="encrypted">
        I dati restano sul dispositivo e sono cifrati con AES-256. Nessun accesso ai tuoi conti: solo inserimenti manuali.
      </mu-callout>
      <mu-callout tone="warning" icon="warning" title="Orizzonte breve: niente asset volatili">
        Mancano meno di 2 anni alla scadenza: con un calo del 30% perderesti 4 mesi di risparmio.
      </mu-callout>
      <mu-callout tone="error" icon="error">
        Svago ha già superato il tetto di € 70.
        <button actions mu-button>Riduci tetti</button>
      </mu-callout>
      <mu-callout tone="success" icon="flag">Gli obiettivi non sono toccati dagli scenari.</mu-callout>
      <mu-card [radius]="28" [gap]="8">
        <mu-callout tone="lowest" size="s" icon="lock">Vede i saldi. Non può fare ordini né prelievi.</mu-callout>
        <mu-callout tone="warning" variant="plain" icon="schedule">Ultimo import 34 giorni fa · dati non aggiornati</mu-callout>
      </mu-card>
      <mu-card tone="primary" [radius]="32">
        <mu-callout tone="glass" size="s" icon="stars">Riconosciuto automaticamente: azionario globale, TER 0,20%.</mu-callout>
      </mu-card>
    </div>

    <!-- ───────── Stat tiles ───────── -->
    <h3 class="demo-title">mu-stat-tile · mu-stat-grid</h3>
    <div class="stack">
      <mu-stat-grid>
        <mu-stat-tile label="Valore" [value]="4630 | euro" />
        <mu-stat-tile label="Target" value="37,6%" sub="€ 4.692" />
        <mu-stat-tile label="Scostamento" [value]="-0.5 | pts" [sub]="-62 | euro" />
        <mu-stat-tile label="Rendimento" [value]="2.9 | pct: { signed: true }" valueTone="success" sub="lordo / anno" />
      </mu-stat-grid>
      <mu-stat-grid [columns]="3">
        <mu-stat-tile tone="primary" size="m" label="Accantonati" value="€ 11.054" />
        <mu-stat-tile size="m" label="Al mese" value="€ 520" />
        <mu-stat-tile tone="success" size="m" label="In linea" value="3 su 4" />
      </mu-stat-grid>
      <mu-stat-grid [columns]="3">
        <mu-stat-tile icon="alarm" label="Sveglie oggi" value="4" />
        <mu-stat-tile icon="newspaper" label="Fonti lette" value="37" />
        <mu-stat-tile icon="description" label="Report" value="1" />
      </mu-stat-grid>
    </div>

    <!-- ───────── Amount ───────── -->
    <h3 class="demo-title">mu-amount</h3>
    <div class="stack amounts">
      <mu-amount [value]="12480.35" decimals="split" />
      <mu-amount [value]="12522.7" size="xl" decimals="inline" />
      <mu-amount [value]="10850" size="xl" decimals="inline" reveal />
      <mu-amount [value]="1280" size="m" signed />
      <mu-amount [value]="-27" size="s" tone="error" />
      <mu-amount [value]="29840" size="xs" />
    </div>

    <!-- ───────── Key/value, divider, scroll row ───────── -->
    <h3 class="demo-title">mu-key-value · mu-divider · mu-scroll-row</h3>
    <div class="stack">
      <mu-card>
        <mu-key-value label="Già pagati" value="€ 462"><span leading class="dot" style="background: var(--mu-primary)"></span></mu-key-value>
        <mu-key-value label="Ancora da pagare" value="€ 744"><span leading class="dot" style="background: var(--mu-tertiary)"></span></mu-key-value>
        <mu-divider />
        <mu-key-value label="Costi ETF (TER)" [value]="-31 | euro" valueTone="error" />
        <mu-key-value size="s" label="Aggiornato" value="2 giorni fa" />
        <mu-key-value size="total" label="Totale investito" [value]="1308.74 | euro: { decimals: 2 }" />
      </mu-card>
      <mu-scroll-row>
        @for (c of chips; track c) {
          <span class="chip-demo">{{ c }}</span>
        }
      </mu-scroll-row>
    </div>

    <!-- ───────── Bottom sheet + bottom actions ───────── -->
    <h3 class="demo-title">mu-bottom-sheet · mu-bottom-actions</h3>
    <div class="frame">
      <mu-bottom-actions row>
        <button mu-button="outlined" size="m">Modifica</button>
        <button mu-button size="m" (click)="sheetOpen.set(true)">Apri sheet</button>
      </mu-bottom-actions>
    </div>
    <mu-bottom-sheet [(open)]="sheetOpen" title="Cambia conto">
      <mu-card tone="tertiary" [padding]="16" direction="row" align="center">
        <mu-media title="Vista famiglia" subtitle="Tutti i conti insieme">
          <mu-list-icon leading icon="family_restroom" shape="flower" tone="tertiary" filled [size]="48" [iconSize]="24" />
          <span trailing class="mu-title-m">€ 29.840</span>
        </mu-media>
      </mu-card>
      <mu-section-header variant="label" title="I MIEI CONTI" />
      <mu-list surface="lowest">
        <mu-list-item tone="primary" headline="Personale" supporting="Fineco · Binance · Illimity" value="€ 12.480">
          <mu-avatar leading initials="M" shape="cookie" tone="primary" filled />
        </mu-list-item>
        <mu-list-item headline="Prova · Casa 2030" supporting="Simulazione, nessun soldo vero" value="€ 0">
          <mu-list-icon leading icon="science" shape="gem" tone="neutral" />
        </mu-list-item>
      </mu-list>
      <ng-container actions>
        <button mu-button="outlined" size="m" icon="settings">Gestisci</button>
        <button mu-button size="m" (click)="sheetOpen.set(false)">Cambia conto</button>
      </ng-container>
    </mu-bottom-sheet>

    <!-- ───────── Format self-check ───────── -->
    <h3 class="demo-title">shared/format · self-check</h3>
    <table class="checks">
      <tbody>
        @for (c of formatCases; track c.expr) {
          <tr [class.fail]="c.actual !== c.expected">
            <td><code>{{ c.expr }}</code></td>
            <td>{{ c.actual }}</td>
            <td>{{ c.actual === c.expected ? '✓' : '✗ atteso ' + c.expected }}</td>
          </tr>
        }
      </tbody>
    </table>
    <p class="mu-label-m" [class.mu-text-success]="formatOk" [class.mu-text-error]="!formatOk">
      {{ formatOk ? 'Tutti i controlli superati' : 'Controlli falliti' }}
    </p>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .intro {
      margin-top: -4px;
    }
    .demo-title {
      margin-top: 20px;
      font-size: 13px;
      font-weight: 700;
      font-family: ui-monospace, monospace;
      color: var(--mu-primary);
    }
    .frame {
      margin-inline: -16px;
      background: var(--mu-surface);
      border-block: 1px dashed var(--mu-outline-variant);
    }
    .stack {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .wrap {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .shapes figure {
      margin: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      width: 64px;
    }
    .account-chip {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 4px 12px 4px 4px;
      border-radius: 20px;
      background: var(--mu-surface-container);
    }
    .below-demo {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .fake-progress {
      height: 4px;
      border-radius: 2px;
      background: linear-gradient(90deg, var(--mu-primary) 66%, var(--mu-secondary-container) 66%);
    }
    .fake-bar {
      width: 170px;
      height: 4px;
      border-radius: 2px;
      background: linear-gradient(90deg, var(--mu-primary) 65%, var(--mu-secondary-container) 65%);
    }
    .tab-panel {
      padding: 12px 16px;
    }
    .hero-row {
      display: flex;
      gap: 12px;
      align-items: flex-start;
    }
    .hero-text {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 4px;
      align-items: flex-start;
    }
    .pct {
      font-size: 22px;
      font-weight: 700;
    }
    .tone-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }
    .glass-bg {
      padding: 6px;
      border-radius: 12px;
      background: var(--mu-tertiary-container);
      color: var(--mu-on-tertiary-container);
    }
    .amounts {
      align-items: flex-start;
      gap: 6px;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 5px;
    }
    .chip-demo {
      padding: 6px 16px;
      border-radius: 8px;
      box-shadow: inset 0 0 0 1px var(--mu-outline-variant);
      font-size: 14px;
      font-weight: 600;
      color: var(--mu-on-surface-variant);
    }
    .checks {
      border-collapse: collapse;
      font-size: 12px;
    }
    .checks td {
      padding: 3px 6px;
      border-bottom: 1px solid var(--mu-surface-container-high);
    }
    .checks tr.fail {
      color: var(--mu-error);
    }
    code {
      font-size: 11px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LayoutShowcase {
  protected readonly tabs: TabItem[] = [
    { id: 'attivita', label: 'Attività' },
    { id: 'chat', label: 'Chat' },
    { id: 'report', label: 'Report' },
    { id: 'memoria', label: 'Memoria' },
  ];
  protected readonly activeTab = signal('attivita');
  protected readonly sheetOpen = signal(false);

  protected readonly cardTones = [
    'surface',
    'low',
    'high',
    'lowest',
    'outlined',
    'primary',
    'secondary',
    'tertiary',
    'success',
    'warning',
    'error',
    'inverse',
  ] as const;
  protected readonly iconTones = ['secondary', 'primary', 'tertiary', 'success', 'warning', 'error', 'neutral'] as const;
  protected readonly badgeTones: MuTone[] = ['neutral', 'primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'inverse'];
  protected readonly shapes: ShapeName[] = ['circle', 'square', 'cookie', 'flower', 'gem', 'burst', 'clover', 'cookie4', 'leaf', 'pill', 'arch'];
  protected readonly chips = ['Liquidità', 'ETF core', 'Tematici', 'Crypto', 'Trading', 'Obbligazioni'];
  protected readonly categories = [
    { name: 'ETF core', sub: '41,2% · € 5.142', color: 'var(--mu-cat-etf)', delta: -2.4 },
    { name: 'Tematici', sub: '12,4% · € 1.548', color: 'var(--mu-cat-thematic)', delta: 0.8 },
    { name: 'Crypto', sub: '5,9% · € 736', color: 'var(--mu-cat-crypto)', delta: 2.3 },
    { name: 'Trading', sub: '1,4% · € 175', color: 'var(--mu-cat-trading)', delta: -0.2 },
  ];

  protected readonly formatCases: FormatCase[] = [
    { expr: 'formatEuro(12480)', actual: formatEuro(12480), expected: '€ 12.480' },
    { expr: 'formatEuro(1000)', actual: formatEuro(1000), expected: '€ 1.000' },
    { expr: 'formatEuro(12480.35, {decimals: 2})', actual: formatEuro(12480.35, { decimals: 2 }), expected: '€ 12.480,35' },
    { expr: 'formatEuro(312, {signed})', actual: formatEuro(312, { signed: true }), expected: '+€ 312' },
    { expr: 'formatEuro(-1508)', actual: formatEuro(-1508), expected: '−€ 1.508' },
    { expr: 'formatEuro(0, {signed})', actual: formatEuro(0, { signed: true }), expected: '€ 0' },
    { expr: "formatEuro(180, {per: 'mese'})", actual: formatEuro(180, { per: 'mese' }), expected: '€ 180/mese' },
    { expr: "formatPrice(73.28, 'quota')", actual: formatPrice(73.28, 'quota'), expected: '€ 73,28/quota' },
    { expr: 'formatPrice(88000)', actual: formatPrice(88000), expected: '€ 88.000' },
    { expr: 'formatInputAmount(2500.5)', actual: formatInputAmount(2500.5), expected: '2.500,50' },
    { expr: 'formatNumber(12480, {compact})', actual: formatNumber(12480, { compact: true }), expected: '12,5k' },
    { expr: "formatDay('2026-01-03', {year: 'always'})", actual: formatDay('2026-01-03', { year: 'always' }), expected: '3 gen 2026' },
    { expr: "formatDay('2026-12-08', {weekday, year: 'never'})", actual: formatDay('2026-12-08', { weekday: true, year: 'never' }), expected: 'mar 8 dic' },
    { expr: "formatFieldDate('2026-12-07')", actual: formatFieldDate('2026-12-07'), expected: '07/12/2026' },
    { expr: "parseFieldDate('7/12/26')", actual: parseFieldDate('7/12/26') ?? '', expected: '2026-12-07' },
    { expr: 'formatEuro(12480, {compact})', actual: formatEuro(12480, { compact: true }), expected: '€ 12,5k' },
    { expr: 'formatEuro(1250000, {compact})', actual: formatEuro(1250000, { compact: true }), expected: '€ 1,3M' },
    { expr: "formatEuro(4.5, {decimals: 'auto'})", actual: formatEuro(4.5, { decimals: 'auto' }), expected: '€ 4,50' },
    { expr: 'formatPercent(37.1)', actual: formatPercent(37.1), expected: '37,1%' },
    { expr: 'formatPercent(2.9, {signed})', actual: formatPercent(2.9, { signed: true }), expected: '+2,9%' },
    { expr: 'formatPercent(-0.13, {decimals: 2})', actual: formatPercent(-0.13, { decimals: 2 }), expected: '−0,13%' },
    { expr: 'formatPercent(0.371, {fraction})', actual: formatPercent(0.371, { fraction: true }), expected: '37,1%' },
    { expr: 'formatPoints(-2.4)', actual: formatPoints(-2.4), expected: '−2,4 pt' },
    { expr: 'formatPoints(0.8)', actual: formatPoints(0.8), expected: '+0,8 pt' },
    { expr: 'formatNumber(0.0495, {decimals: 4})', actual: formatNumber(0.0495, { decimals: 4 }), expected: '0,0495' },
    { expr: 'formatNumber(-12)', actual: formatNumber(-12), expected: '−12' },
  ].map((c) => ({ ...c, actual: nb(c.actual) }));
  protected readonly formatOk = this.formatCases.every((c) => c.actual === c.expected);

  protected noop(): void {}
}
