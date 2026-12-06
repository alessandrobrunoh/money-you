import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import {
  BarChart,
  BarDatum,
  BarList,
  BarListItem,
  DonutChart,
  DotTimeline,
  Funnel,
  Gauge,
  HeatTiles,
  Heatmap,
  HeatmapCell,
  Legend,
  LegendItem,
  LineChart,
  ProgressBar,
  ProgressRing,
  SegmentedProgress,
  Sparkline,
  StackedBar,
  TimelineItem,
  WaterfallChart,
  WaterfallStep,
  type ChartSegment,
} from '../charts';

// ---------- Mock data (numbers taken from the mockups) ----------

const ALLOCATION: ChartSegment[] = [
  { value: 37.1, color: 'var(--mu-cat-cash)', label: 'Liquidità' },
  { value: 41.2, color: 'var(--mu-cat-etf)', label: 'ETF core' },
  { value: 12.4, color: 'var(--mu-cat-thematic)', label: 'Tematici' },
  { value: 5.9, color: 'var(--mu-cat-crypto)', label: 'Crypto' },
  { value: 1.4, color: 'var(--mu-cat-trading)', label: 'Trading' },
];

const ALLOCATION_LEGEND: LegendItem[] = [
  { color: 'var(--mu-cat-cash)', label: 'Liquidità', value: '37,1%' },
  { color: 'var(--mu-cat-etf)', label: 'ETF core', value: '41,2%', tone: 'error' },
  { color: 'var(--mu-cat-thematic)', label: 'Tematici', value: '12,4%' },
  { color: 'var(--mu-cat-crypto)', label: 'Crypto', value: '5,9%', tone: 'error' },
  { color: 'var(--mu-cat-trading)', label: 'Trading', value: '1,4%' },
];

const FAMILY: ChartSegment[] = [
  { value: 12480, color: 'var(--mu-primary-fixed-dim)', label: 'Papà' },
  { value: 8210, color: 'var(--mu-primary-light)', label: 'Cointestato' },
  { value: 6000, color: 'var(--mu-tertiary-container)', label: 'Mamma' },
  { value: 3150, color: 'var(--mu-success-light)', label: 'Ethan' },
  { value: 1240, color: 'var(--mu-warning-container)', label: 'Carol' },
];

const MONTHS = ['G', 'F', 'M', 'A', 'M', 'G', 'L', 'A', 'S', 'O', 'N', 'D'];

const HOME_TREND = [11120, 11290, 11180, 11520, 11630, 11460, 11800, 11910, 11850, 12140, 12310, 12480];
const VALORE = [13, 40, 26, 60, 6, 54, 67, 81, 67, 88, 95, 100];
const VERSATO = VALORE.map((_, i) => 13 + i * 5.6);
const BTC = [6, 32, 19, 70, 96, 77, 128, 160, 134, 115, 122, 112].map((v) => 9000 + v * 16.5);

/** 20-year compound projection (5.6 simulator): gross 6%, net after costs ~5.2%. */
function project(rate: number): number[] {
  return Array.from({ length: 21 }, (_, y) => {
    let v = 12480;
    for (let i = 0; i < y; i++) v = v * (1 + rate) + 12000;
    return Math.round(v);
  });
}

const DEPOSITS: BarDatum[] = MONTHS.map((label, i) => {
  const value = i === 4 ? 700 : i === 8 ? 600 : i === 10 ? 800 : 1000;
  return { label, value, color: value < 1000 ? 'var(--mu-tertiary)' : undefined };
});

const RISK_PATH: BarDatum[] = Array.from({ length: 12 }, (_, i) => {
  const equity = 85 - i * 2.5;
  const first = i === 0;
  return {
    segments: [
      { value: equity, color: first ? 'var(--mu-success)' : 'var(--mu-success-container)' },
      { value: 100 - equity, color: first ? 'var(--mu-tertiary)' : 'var(--mu-tertiary-container)' },
    ],
  };
});

const PNL: BarDatum[] = [
  { label: 'gen', value: 1.8 },
  { label: 'feb', value: -0.6 },
  { label: 'mar', value: 2.4 },
  { label: 'apr', value: -5.1 },
  { label: 'mag', value: 3.2 },
  { label: 'giu', value: 1.1 },
].map((b) => ({ ...b, color: b.value < 0 ? 'var(--mu-error)' : 'var(--mu-primary)' }));

const WATERFALL: WaterfallStep[] = [
  { label: 'Inizio', value: 11200, total: true, valueLabel: '11,2k' },
  { label: 'Versato', value: 1000, color: 'var(--mu-primary)', valueLabel: '+1000' },
  { label: 'ETF', value: 350, valueLabel: '+350' },
  { label: 'Crypto', value: -42, valueLabel: '−42' },
  { label: 'Liquid.', value: 4, valueLabel: '+4' },
  { label: 'Fine', total: true, valueLabel: '12,5k' },
];

const CONTRIBUTIONS: BarListItem[] = [
  { label: 'ETF core', value: 820, valueLabel: '+€ 820', color: 'var(--mu-cat-etf)' },
  { label: 'Crypto', value: 210, valueLabel: '+€ 210', color: 'var(--mu-cat-crypto)' },
  { label: 'Tematici', value: 190, valueLabel: '+€ 190', color: 'var(--mu-cat-thematic)' },
  { label: 'Liquidità', value: 97, valueLabel: '+€ 97', color: 'var(--mu-cat-cash)' },
  { label: 'Trading', value: -37, valueLabel: '−€ 37' },
];

const GROSS_TO_NET: BarListItem[] = [
  { label: 'Guadagno lordo', value: 1280, valueLabel: '+€ 1280', tone: 'primary' },
  { label: 'Costi ETF (TER)', value: -31, valueLabel: '−€ 31' },
  { label: 'Commissioni broker', value: -24, valueLabel: '−€ 24' },
  { label: 'Bollo e Tobin', value: -33, valueLabel: '−€ 33' },
  { label: 'Tasse realizzate', value: -118, valueLabel: '−€ 118' },
  { label: 'Guadagno netto', value: 1074, valueLabel: '+€ 1074', color: 'var(--mu-success)', tone: 'success' },
];

const EXPOSURE: BarListItem[] = [
  { label: 'Azioni', value: 60.4, valueLabel: '60,4%' },
  { label: 'Liquidità', value: 37.5, valueLabel: '37,5%', color: 'var(--mu-cat-cash)' },
  { label: 'Crypto', value: 6.3, valueLabel: '6,3%', color: 'var(--mu-cat-crypto)' },
  { label: 'Dollaro USA', value: 38, valueLabel: '38%', color: 'var(--mu-cat-thematic)' },
];

const RUNS: BarListItem[] = [
  { label: 'Notizie', value: 49, valueLabel: '49' },
  { label: 'Mattino', value: 7, valueLabel: '7', color: 'var(--mu-primary-light)' },
  { label: 'Da solo', value: 4, valueLabel: '4', color: 'var(--mu-tertiary)' },
  { label: 'Volatilità', value: 2, valueLabel: '2', color: 'var(--mu-warning)' },
  { label: 'Macro', value: 2, valueLabel: '2', color: 'var(--mu-secondary)' },
];

const P: HeatmapCell = { color: 'var(--mu-primary)', label: 'pianificata' };
const MK: HeatmapCell = { color: 'var(--mu-warning)', label: 'mercato' };
const S: HeatmapCell = { color: 'var(--mu-tertiary)', shape: 'round', label: 'da solo' };
const WAKES: (HeatmapCell | null)[][] = [
  [P, P, P, P, P, null, null],
  [MK, MK, S, MK, MK, null, P],
  [S, P, MK, MK, P, P, null],
  [P, MK, P, S, MK, null, null],
];

const RETURNS = [1.8, -0.6, 2.4, -5.1, 3.2, 1.1, 0.4, -1.2, 2, 1.6, 0.9, -0.3].map((value, i) => ({
  label: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'][i],
  value,
}));

const YEAR: TimelineItem[] = MONTHS.map((label, i) => ({
  label,
  state: i === 11 ? 'current' : [4, 8, 10].includes(i) ? 'missed' : 'done',
  progress: i === 11 ? 75 : undefined,
}));

/** Live catalogue of every chart & progress component with realistic data (route `/ui#charts`). */
@Component({
  selector: 'mu-charts-showcase',
  imports: [
    BarChart,
    BarList,
    DonutChart,
    DotTimeline,
    Funnel,
    Gauge,
    HeatTiles,
    Heatmap,
    Legend,
    LineChart,
    ProgressBar,
    ProgressRing,
    SegmentedProgress,
    Sparkline,
    StackedBar,
    WaterfallChart,
  ],
  template: `
    <h2 class="mu-title-l">Grafici e progressi</h2>

    <!-- ===== Donut ===== -->
    <h3 class="mu-title-m">mu-donut-chart</h3>
    <div class="card">
      <span class="mu-label-m note">2.1 Allocazione · 124px, gap 3</span>
      <div class="row">
        <mu-donut-chart [segments]="allocation" [size]="124">
          <span class="mu-headline-s">5</span>
          <span class="mu-body-s mu-text-variant">categorie</span>
        </mu-donut-chart>
        <mu-legend class="grow" [items]="allocationLegend" />
      </div>
    </div>
    <div class="wrap">
      <div class="card hero">
        <span class="mu-label-m">2.2 · 110px, spessore 21</span>
        <mu-donut-chart
          [segments]="[
            { value: 64.8, color: 'var(--mu-primary)', label: 'Conto deposito' },
            { value: 25.9, color: 'var(--mu-cat-cash)', label: 'Conto corrente' },
            { value: 9.3, color: 'var(--mu-tertiary)', label: 'XEON' },
          ]"
          [size]="110"
          [thickness]="21"
          [gap]="2"
        />
      </div>
      <div class="card">
        <span class="mu-label-m note">Arrotondato (expressive)</span>
        <mu-donut-chart [segments]="allocation" [size]="110" [thickness]="18" [gap]="4" [cornerRadius]="4">
          <span class="mu-title-m">12</span>
          <span class="mu-body-s mu-text-variant">voci</span>
        </mu-donut-chart>
      </div>
    </div>
    <div class="card dark">
      <span class="mu-label-m">8.2 Famiglia · card scura</span>
      <div class="row">
        <mu-donut-chart [segments]="family" [size]="112" [thickness]="19" [gap]="2">
          <span class="mu-title-l">5</span>
          <span class="mu-body-s">conti</span>
        </mu-donut-chart>
        <mu-donut-chart
          [segments]="[
            { value: 462, color: 'var(--mu-outline)', label: 'Già pagati' },
            { value: 744, color: 'var(--mu-tertiary)', label: 'Ancora da pagare' },
          ]"
          [size]="88"
          [thickness]="16"
          [gap]="2"
        >
          <span class="mu-label-l">€ 1.206</span>
        </mu-donut-chart>
      </div>
    </div>

    <!-- ===== Progress ring ===== -->
    <h3 class="mu-title-m">mu-progress-ring</h3>
    <div class="card" style="background: var(--mu-secondary-container)">
      <div class="row">
        <mu-progress-ring [value]="94" [size]="96" [thickness]="7.68" trackColor="#fff" ariaLabel="Aderenza al piano">
          <span class="mu-headline-s">94</span>
          <span class="mu-body-s mu-text-variant">/ 100</span>
        </mu-progress-ring>
        <div class="grow">
          <p class="mu-title-m">Aderenza al piano</p>
          <p class="mu-body-s">2.3 · flat, track bianca, estremi netti (come nel mockup)</p>
        </div>
      </div>
    </div>
    <div class="wrap">
      <div class="card hero center">
        <mu-progress-ring [value]="89" [size]="128" [thickness]="12.8" trackColor="#fff">
          <span class="mu-headline-m">89%</span>
          <span class="mu-body-s">fatto</span>
        </mu-progress-ring>
        <span class="mu-label-s">4.4 · 128px</span>
      </div>
      <div class="card center">
        <mu-progress-ring [value]="seconds()" [max]="30" [size]="52" [thickness]="5.2" ariaLabel="Scadenza codice">
          <span class="mu-label-m">{{ seconds() }}s</span>
        </mu-progress-ring>
        <span class="mu-label-s note">1.5 countdown live</span>
      </div>
      <div class="card center">
        <div class="row">
          <mu-progress-ring [value]="99" [size]="44" [thickness]="4.4" color="var(--mu-success)" trackColor="var(--mu-success-container)">
            <span class="mu-label-m">99</span>
          </mu-progress-ring>
          <mu-progress-ring [value]="71" [size]="44" [thickness]="4.4" color="var(--mu-warning)" trackColor="var(--mu-warning-container)">
            <span class="mu-label-m">71</span>
          </mu-progress-ring>
          <mu-progress-ring [value]="4.3" [size]="72" color="var(--mu-error)" trackColor="#fff">
            <span class="mu-label-l">4,3%</span>
          </mu-progress-ring>
        </div>
        <span class="mu-label-s note">3.7 confidenza · 3.4 peso</span>
      </div>
    </div>
    <div class="card hero center">
      <mu-progress-ring [value]="62" [size]="200" [thickness]="10" wavy rounded [gap]="6" trackColor="#fff" ariaLabel="Giappone 2027">
        <span class="mu-headline-m">62%</span>
        <span class="mu-body-s">raggiunto</span>
      </mu-progress-ring>
      <span class="mu-label-s">Variante expressive: wavy + rounded + gap 6</span>
      <div class="row">
        <mu-progress-ring [value]="87" [size]="56" [thickness]="5" rounded [gap]="4">
          <span class="mu-label-m">87%</span>
        </mu-progress-ring>
        <mu-progress-ring [value]="35" [size]="56" [thickness]="5" wavy rounded [gap]="4" color="var(--mu-tertiary)" />
        <mu-progress-ring [value]="18" [size]="72" [thickness]="5.76" color="var(--mu-success)">
          <span class="mu-label-l">18%</span>
        </mu-progress-ring>
      </div>
    </div>

    <!-- ===== Progress bar ===== -->
    <h3 class="mu-title-m">mu-progress-bar</h3>
    <div class="card">
      <div class="between">
        <span class="mu-headline-s">Mancano 110 €</span><span class="mu-title-l mu-text-primary">89%</span>
      </div>
      <mu-progress-bar [value]="89" wavy ariaLabel="Piano di dicembre" />
      <span class="mu-body-s note">2.1 · wavy, gap 4, stop dot</span>
      <mu-progress-bar [value]="58" wavy animated color="var(--mu-warning)" trackColor="var(--mu-warning-container)" />
      <span class="mu-body-s note">3.1 · wavy animata (rispetta reduced motion)</span>
    </div>
    <div class="card" style="background: var(--mu-success-container)">
      <mu-progress-bar [value]="100" wavy color="var(--mu-success)" />
      <span class="mu-body-s">6.1 Fondo emergenza 100% · onda piena, niente track</span>
      <div class="row">
        <mu-progress-bar class="grow" [value]="100" wavy color="var(--mu-success)" />
        <span class="mu-title-s mu-text-success">Forte</span>
      </div>
    </div>
    <div class="card hero">
      <div class="between">
        <span class="mu-title-s">Attuale vs target</span><span class="mu-title-s mu-text-primary">mancano € 62</span>
      </div>
      <mu-progress-bar [value]="82.4" [target]="83.3" [thickness]="12" trackColor="rgb(255 255 255 / 60%)" />
      <span class="mu-body-s">2.2 · 12px con tick target</span>
    </div>
    <div class="card">
      <span class="mu-label-m note">Mini barre sotto le righe (2.2, 2.4, 5.1)</span>
      <div style="width: 170px; display: flex; flex-direction: column; gap: 10px">
        <mu-progress-bar [value]="66" [stop]="false" />
        <mu-progress-bar [value]="96" [thickness]="4" color="var(--mu-success)" trackColor="var(--mu-surface-container-highest)" [stop]="false" />
        <mu-progress-bar [value]="80" [thickness]="6" color="var(--mu-warning)" />
        <mu-progress-bar [value]="3" [thickness]="4" color="var(--mu-tertiary)" [stop]="false" />
      </div>
    </div>

    <!-- ===== Segmented progress ===== -->
    <h3 class="mu-title-m">mu-segmented-progress</h3>
    <div class="card hero">
      <mu-segmented-progress [segments]="30" [filled]="11" trackColor="rgb(255 255 255 / 60%)" valueText="22 rate pagate su 60" />
      <span class="mu-body-s">5.3 · 22 rate pagate su 60 · ultima il 15 gen 2030</span>
    </div>

    <!-- ===== Line chart ===== -->
    <h3 class="mu-title-m">mu-line-chart</h3>
    <div class="card hero">
      <span class="mu-title-s">2.1 Patrimonio · 64px</span>
      <mu-line-chart [height]="64" [series]="[{ values: homeTrend, area: true, endDot: true, label: 'Patrimonio' }]" />
    </div>
    <div class="card hero">
      <span class="mu-title-s">2.3 Rendimento 12 mesi · Valore vs Versato</span>
      <mu-line-chart
        [height]="110"
        [series]="[
          { values: valore, area: true, endDot: true, label: 'Valore' },
          { values: versato, color: 'var(--mu-on-primary-container)', width: 2, dashed: true, opacity: 0.53, label: 'Versato' },
        ]"
        [labels]="['gen', 'apr', 'lug', 'ott', 'dic']"
        labelColor="rgb(33 0 93 / 67%)"
        ariaLabel="Valore da 10.130 a 12.480 euro, versato da 10.130 a 11.200 euro"
      />
      <mu-legend
        orientation="horizontal"
        marker="line"
        [items]="[
          { color: 'var(--mu-primary)', label: 'Valore' },
          { color: 'rgb(33 0 93 / 53%)', label: 'Versato' },
        ]"
      />
    </div>
    <div class="card">
      <span class="mu-title-s">2.6 Bitcoin · 170px, prezzo medio tratteggiato</span>
      <mu-line-chart
        [height]="170"
        [series]="[{ values: btc, area: true, endDot: true, label: 'BTC' }]"
        [references]="[{ value: 9120, color: 'var(--mu-tertiary)' }]"
      />
      <mu-legend orientation="horizontal" marker="line" [items]="[{ color: 'var(--mu-tertiary)', label: 'Tuo prezzo medio 9.120 €' }]" />
    </div>
    <div class="card hero">
      <span class="mu-title-s">5.6 Simulatore · Lordo / Netto, curva smooth</span>
      <mu-line-chart
        [height]="120"
        smooth
        [series]="[
          { values: lordo, area: true, endDot: true, label: 'Lordo' },
          { values: netto, color: 'var(--mu-tertiary)', width: 2, dashed: true, label: 'Netto' },
        ]"
        [labels]="['oggi', '5 a', '10 a', '15 a', '20 a']"
      />
    </div>
    <div class="card">
      <span class="mu-title-s">6.3 Proiezione · obiettivo 3.000 € + griglia</span>
      <mu-line-chart
        [height]="120"
        [grid]="4"
        [series]="[
          { values: [0, 180, 360, 540, 720, 900, 1080, 1260, 1440, 1620, 1800, 1980, 2160, 2340, 2520, 2700, 2880, 3000], area: true, endDot: true, label: 'Base' },
          { values: [0, 150, 300, 450, 600, 750, 900, 1050, 1200, 1350, 1500, 1650, 1800, 1950, 2100, 2250, 2400, 2550], color: 'var(--mu-tertiary)', width: 2, dashed: true, label: 'Se salti 3 versamenti' },
        ]"
        [references]="[{ value: 3000, color: 'var(--mu-success)' }]"
      />
    </div>
    <div class="card" style="background: var(--mu-surface-container-low)">
      <span class="mu-title-s">8.6 Conto Ethan · reale + proiezione (null = buco)</span>
      <mu-line-chart
        [height]="80"
        [series]="[
          { values: [3150, 3700, 4400, 5200, 6100, 7200, null, null, null, null, null, null, null], color: 'var(--mu-success)', area: true, label: 'Reale' },
          { values: [null, null, null, null, null, 7200, 8500, 10000, 11800, 14000, 16800, 20500, 25000], color: 'var(--mu-outline-variant)', width: 2, dashed: true, endDot: true, label: 'Stima' },
        ]"
        [labels]="['oggi', '2032', '2038']"
      />
    </div>

    <!-- ===== Sparkline ===== -->
    <h3 class="mu-title-m">mu-sparkline</h3>
    <div class="tiles">
      <div class="tile">
        <span class="mu-body-s note">FTSE All-World</span>
        <span class="mu-title-m mu-text-success">+0,42%</span>
        <mu-sparkline [values]="[7, 14, 10, 17, 20, 21]" color="var(--mu-success)" [width]="undefined" />
      </div>
      <div class="tile">
        <span class="mu-body-s note">S&amp;P 500</span>
        <span class="mu-title-m mu-text-success">+0,61%</span>
        <mu-sparkline [values]="[10, 9, 12, 14, 15, 19]" color="var(--mu-success)" [width]="undefined" />
      </div>
      <div class="tile">
        <span class="mu-body-s note">Bitcoin</span>
        <span class="mu-title-m mu-text-error">−1,24%</span>
        <mu-sparkline [values]="[20, 21, 16, 14, 12, 9]" color="var(--mu-error)" [width]="undefined" />
      </div>
    </div>

    <!-- ===== Bar chart ===== -->
    <h3 class="mu-title-m">mu-bar-chart</h3>
    <div class="card">
      <span class="mu-title-m">Versamenti mensili</span>
      <mu-bar-chart [bars]="deposits" [height]="90" />
      <span class="mu-body-s mu-text-error" style="color: var(--mu-tertiary)">3 mesi sotto il piano · maggio, settembre, novembre</span>
    </div>
    <div class="card">
      <span class="mu-title-m">Rendimenti (negativi) + target 2%</span>
      <mu-bar-chart [bars]="pnl" [height]="110" [target]="2" [gap]="8" />
    </div>
    <div class="card">
      <span class="mu-title-m">8.6 Percorso di rischio · colonne impilate</span>
      <mu-bar-chart [bars]="riskPath" [height]="90" [gap]="4" [radius]="6" />
      <mu-legend
        orientation="horizontal"
        [items]="[
          { color: 'var(--mu-success)', label: 'Azionario globale 85%' },
          { color: 'var(--mu-tertiary)', label: 'Obbligazioni 15%' },
        ]"
      />
    </div>

    <!-- ===== Waterfall ===== -->
    <h3 class="mu-title-m">mu-waterfall-chart</h3>
    <div class="card">
      <span class="mu-title-m">7.6 Da dove arriva la crescita</span>
      <mu-waterfall-chart [steps]="waterfall" [height]="150" />
    </div>

    <!-- ===== Gauge ===== -->
    <h3 class="mu-title-m">mu-gauge</h3>
    <div class="card hero center">
      <mu-gauge [value]="5.2" [max]="10" [band]="{ from: 4, to: 6 }" ariaLabel="Rischio del portafoglio">
        <span class="mu-display-l">5,2</span>
        <span class="mu-body-s">su 10</span>
      </mu-gauge>
    </div>

    <!-- ===== Stacked bar ===== -->
    <h3 class="mu-title-m">mu-stacked-bar</h3>
    <div class="card hero">
      <span class="mu-title-s">3.3 Totale su 3 piattaforme</span>
      <mu-stacked-bar
        [segments]="[
          { value: 7116, color: 'var(--mu-primary)', label: 'Trade Republic' },
          { value: 4620, color: 'var(--mu-inverse-surface)', label: 'Revolut' },
          { value: 786, color: 'var(--mu-tertiary)', label: 'Kraken' },
        ]"
      />
      <mu-legend
        orientation="horizontal"
        [items]="[
          { color: 'var(--mu-primary)', label: 'Trade Republic' },
          { color: 'var(--mu-inverse-surface)', label: 'Revolut' },
          { color: 'var(--mu-tertiary)', label: 'Kraken' },
        ]"
      />
    </div>
    <div class="card">
      <div class="between"><span class="mu-title-m">8.2 Di chi è</span><span class="mu-body-s note">cointestato 50/50</span></div>
      <mu-stacked-bar
        [height]="20"
        [gap]="4"
        [segments]="[
          { value: 16585, color: 'var(--mu-primary)', label: 'Papà' },
          { value: 10105, color: 'var(--mu-tertiary)', label: 'Mamma' },
          { value: 3150, color: 'var(--mu-success)', label: 'Ethan' },
          { value: 1240, color: 'var(--mu-warning)', label: 'Carol' },
        ]"
      />
      <mu-legend
        [items]="[
          { color: 'var(--mu-primary)', label: 'Papà', value: '€ 16.585' },
          { color: 'var(--mu-tertiary)', label: 'Mamma', value: '€ 10.105' },
          { color: 'var(--mu-success)', label: 'Ethan', value: '€ 3.150' },
          { color: 'var(--mu-warning)', label: 'Carol', value: '€ 1.240' },
        ]"
      />
    </div>
    <div class="card" style="background: var(--mu-error-container)">
      <span class="mu-title-s">5.4 Imposte stimate · con max (resto = track)</span>
      <mu-stacked-bar
        [max]="400"
        trackColor="rgb(255 255 255 / 60%)"
        [segments]="[
          { value: 265, color: 'var(--mu-tertiary)', label: 'ETF e azioni' },
          { value: 59, color: 'var(--mu-cat-crypto)', label: 'Crypto' },
        ]"
      />
    </div>

    <!-- ===== Legend ===== -->
    <h3 class="mu-title-m">mu-legend</h3>
    <div class="card">
      <mu-legend
        size="s"
        [items]="[
          { color: 'var(--mu-cat-etf)', label: 'Costi ETF (TER)', value: '€ 17,4' },
          { color: 'var(--mu-cat-cash)', label: 'Bollo / IVAFE 0,2%', value: '€ 14,2' },
          { color: 'var(--mu-cat-crypto)', label: 'Bollo crypto 0,2%', value: '€ 1,6' },
        ]"
      />
      <mu-legend
        orientation="horizontal"
        [items]="[
          { color: 'var(--mu-primary)', label: 'Lordo', marker: 'line' },
          { color: 'var(--mu-tertiary)', label: 'Netto', marker: 'dash' },
          { color: 'var(--mu-warning)', label: 'Mercato' },
          { color: 'var(--mu-cat-trading)', label: 'Trading', marker: 'square' },
        ]"
      />
    </div>

    <!-- ===== Bar list ===== -->
    <h3 class="mu-title-m">mu-bar-list</h3>
    <div class="card">
      <span class="mu-title-m">2.3 Chi ha fatto il rendimento · inline</span>
      <mu-bar-list [items]="contributions" [thickness]="10" hideTrack labelWidth="1fr" barWidth="140px" />
    </div>
    <div class="card">
      <span class="mu-title-m">2.3 Dal lordo al netto · stacked</span>
      <mu-bar-list layout="stacked" [items]="grossToNet" [thickness]="8" trackColor="#fff" [gap]="10" />
    </div>
    <div class="card">
      <span class="mu-title-m">2.4 Esposizione · 12px + stop</span>
      <mu-bar-list layout="stacked" [items]="exposure" [thickness]="12" [max]="100" trackColor="#fff" stop />
    </div>
    <div class="card">
      <span class="mu-title-m">7.3 Esecuzioni per automazione</span>
      <mu-bar-list [items]="runs" [thickness]="12" labelWidth="80px" barWidth="1fr" hideTrack />
    </div>

    <!-- ===== Heatmap ===== -->
    <h3 class="mu-title-m">mu-heatmap · mu-heat-tiles</h3>
    <div class="card">
      <span class="mu-title-m">7.3 Quando si è svegliato</span>
      <mu-heatmap [rows]="['06', '12', '18', '24']" [columns]="['L', 'M', 'M', 'G', 'V', 'S', 'D']" [cells]="wakes" />
      <mu-legend
        orientation="horizontal"
        [items]="[
          { color: 'var(--mu-primary)', label: 'Pianificata' },
          { color: 'var(--mu-warning)', label: 'Mercato' },
          { color: 'var(--mu-tertiary)', label: 'Da solo' },
        ]"
      />
    </div>
    <div class="card">
      <span class="mu-title-m">2.3 Rendimenti mensili</span>
      <mu-heat-tiles [tiles]="returns" ariaLabel="Rendimenti mensili 2025" />
    </div>

    <!-- ===== Dot timeline ===== -->
    <h3 class="mu-title-m">mu-dot-timeline</h3>
    <div class="card">
      <div class="between"><span class="mu-title-m">Ultimi 12 mesi</span><span class="mu-title-s mu-text-primary">9 su 12 completi</span></div>
      <mu-dot-timeline [items]="year" ariaLabel="Ultimi 12 mesi" />
    </div>

    <!-- ===== Funnel ===== -->
    <h3 class="mu-title-m">mu-funnel</h3>
    <div class="card">
      <span class="mu-title-m">7.3 Dal rumore a una notifica</span>
      <mu-funnel
        ariaLabel="Dal rumore a una notifica"
        [steps]="[
          { value: 980, label: 'Articoli letti' },
          { value: 46, label: 'Sui tuoi asset' },
          { value: 9, label: 'Impatto ≥ medio' },
          { value: 4 },
        ]"
      />
      <span class="mu-body-s note">4 notifiche su 980 articoli: l'agente ti disturba solo quando conta.</span>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    h3 { margin: 16px 4px 0; }
    .card { display: flex; flex-direction: column; gap: 14px; padding: 20px; border-radius: var(--mu-radius-xxl); background: var(--mu-surface-container); }
    .hero { background: var(--mu-primary-container); border-radius: 32px; color: var(--mu-on-primary-container); }
    .dark { background: var(--mu-inverse-surface); color: var(--mu-inverse-on-surface); }
    .row { display: flex; align-items: center; gap: 16px; }
    .wrap { display: flex; flex-wrap: wrap; align-items: stretch; gap: 16px; }
    .wrap > .card { flex: 1 1 140px; align-items: center; }
    .grow { flex: 1 1 0; min-width: 0; }
    .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .tile { display: flex; flex-direction: column; gap: 8px; padding: 14px; border-radius: var(--mu-radius-xl); background: var(--mu-surface-container); }
    .between { display: flex; justify-content: space-between; align-items: baseline; }
    .center { display: flex; flex-direction: column; align-items: center; gap: 12px; }
    .note { color: var(--mu-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChartsShowcase {
  protected readonly allocation = ALLOCATION;
  protected readonly allocationLegend = ALLOCATION_LEGEND;
  protected readonly family = FAMILY;
  protected readonly homeTrend = HOME_TREND;
  protected readonly valore = VALORE;
  protected readonly versato = VERSATO;
  protected readonly btc = BTC;
  protected readonly lordo = project(0.06);
  protected readonly netto = project(0.052);
  protected readonly deposits = DEPOSITS;
  protected readonly riskPath = RISK_PATH;
  protected readonly pnl = PNL;
  protected readonly waterfall = WATERFALL;
  protected readonly contributions = CONTRIBUTIONS;
  protected readonly grossToNet = GROSS_TO_NET;
  protected readonly exposure = EXPOSURE;
  protected readonly runs = RUNS;
  protected readonly wakes = WAKES;
  protected readonly returns = RETURNS;
  protected readonly year = YEAR;

  /** 1.5 two-factor countdown: 30 s cycle. */
  protected readonly seconds = signal(18);

  constructor() {
    const timer = setInterval(() => this.seconds.update((s) => (s <= 1 ? 30 : s - 1)), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
