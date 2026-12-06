import type { WaterfallStep } from '../../../shared/charts';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTextTone, MuTone } from '../../../shared/ui/tone/tone';

/** 7.5 Report del mattino and 7.6 Report settimanale — mock content. */

// ---------------------------------------------------------------- 7.5 morning

export interface ReportNews {
  readonly title: string;
  readonly meta: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  readonly impact: string;
  readonly impactTone: MuTone;
}

export interface ReportAction {
  readonly text: string;
  readonly icon: string;
  readonly tone: MuTone;
  /** Optional inline action (label + route). */
  readonly action?: { readonly label: string; readonly link: string };
}

export const AGENT_A_MORNING = {
  meta: "Scritto dall'agente · ven 5 dic, 07:00 · 41 s",
  title: 'Giornata tranquilla, occhio alla BCE alle 14:15',
  yesterday: 0.31,
  week: 1.8,
  adherence: 94,
  summary:
    'Gli ETF globali hanno chiuso in leggero rialzo, trainati dalla tecnologia USA. Bitcoin è stabile sopra i 10.800 €. Nessun asset si è mosso abbastanza da cambiare il tuo piano.',
  news: [
    {
      title: "Semiconduttori: nuovi limiti all'export verso la Cina",
      meta: 'Semiconduttori · 3% del piano',
      icon: 'memory',
      shape: 'cookie',
      tone: 'warning',
      impact: 'Impatto medio',
      impactTone: 'warning',
    },
    {
      title: 'BCE oggi: atteso taglio di 25 pb',
      meta: 'Risparmio Revolut · tasso 2,25%',
      icon: 'account_balance',
      shape: 'square',
      tone: 'secondary',
      impact: 'Da seguire',
      impactTone: 'secondary',
    },
    {
      title: 'Spot Bitcoin ETF: afflussi record a novembre',
      meta: 'Bitcoin · 4,3%',
      icon: 'currency_bitcoin',
      shape: 'circle',
      tone: 'success',
      impact: 'Positivo',
      impactTone: 'success',
    },
  ] satisfies ReportNews[],
  actions: [
    { text: 'Niente da vendere o comprare oggi', icon: 'check', tone: 'success' },
    { text: 'Se la BCE taglia, il conto Revolut potrebbe scendere al 2%: ti avviso io', icon: 'notifications_active', tone: 'secondary' },
    {
      text: 'Aggiorna Trade Republic: dati fermi da 34 giorni',
      icon: 'sync_problem',
      tone: 'warning',
      action: { label: 'Aggiorna', link: '/connections' },
    },
  ] satisfies ReportAction[],
};

// ---------------------------------------------------------------- 7.6 weekly

export interface ReportPrediction {
  readonly title: string;
  readonly outcome: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
}

export interface ScenarioRow {
  readonly label: string;
  readonly value: string;
  readonly delta: string;
  readonly deltaTone: MuTextTone;
}

export type EcbScenario = 'none' | 'cut25' | 'cut50';

export interface NextWeekEvent {
  readonly day: string;
  readonly dayTone: 'tertiary' | 'primary';
  readonly title: string;
  readonly detail: string;
  readonly link: string;
}

export const AGENT_A_WEEKLY = {
  number: 48,
  overline: '1–7 dic · 3 min di lettura',
  title: '+€ 1.312 in una settimana. Quasi tutto merito tuo.',
  subtitle: 'Il versamento di dicembre pesa più del mercato: hai fatto la cosa giusta.',
  predictions: [
    { title: 'La BCE taglia i tassi', outcome: 'Giusta · −25 pb', icon: 'check', shape: 'cookie', tone: 'success' },
    { title: 'BTC resta sopra 11.000 €', outcome: 'Sbagliata · ora 10.850 €', icon: 'close', shape: 'flower', tone: 'error' },
    { title: 'Pausa sugli acquisti crypto', outcome: 'Applicata', icon: 'pause', shape: 'gem', tone: 'secondary' },
  ] satisfies ReportPrediction[],
  growth: [
    { label: 'Inizio', value: 11200, total: true, valueLabel: '11,2k' },
    { label: 'Versato', value: 1000, color: 'var(--mu-primary)', valueLabel: '+1000' },
    { label: 'ETF', value: 350, valueLabel: '+350' },
    { label: 'Crypto', value: -42, valueLabel: '−42' },
    { label: 'Liquid.', value: 4, valueLabel: '+4' },
    { label: 'Fine', total: true, valueLabel: '12,5k' },
  ] satisfies WaterfallStep[],
  scenarioTitle: 'Se la BCE taglia ancora a gennaio',
  scenarios: {
    none: {
      rows: [
        { label: 'Tasso conto deposito', value: '2,25%', delta: 'invariato', deltaTone: 'variant' },
        { label: "Interessi all'anno", value: '€ 48', delta: 'invariato', deltaTone: 'variant' },
        { label: 'Giappone 2027', value: 'luglio', delta: 'invariato', deltaTone: 'variant' },
      ],
      verdict: 'Non serve spostare soldi.',
    },
    cut25: {
      rows: [
        { label: 'Tasso conto deposito', value: '2,00%', delta: '−0,25', deltaTone: 'error' },
        { label: "Interessi all'anno", value: '€ 43', delta: '−€ 5', deltaTone: 'error' },
        { label: 'Giappone 2027', value: 'luglio', delta: 'invariato', deltaTone: 'variant' },
      ],
      verdict: 'Non serve spostare soldi.',
    },
    cut50: {
      rows: [
        { label: 'Tasso conto deposito', value: '1,75%', delta: '−0,50', deltaTone: 'error' },
        { label: "Interessi all'anno", value: '€ 37', delta: '−€ 11', deltaTone: 'error' },
        { label: 'Giappone 2027', value: 'luglio', delta: 'invariato', deltaTone: 'variant' },
      ],
      verdict: 'Valuta un conto vincolato: rende ancora il 3%.',
    },
  } satisfies Record<EcbScenario, { rows: ScenarioRow[]; verdict: string }>,
  nextWeek: [
    { day: 'LUN', dayTone: 'tertiary', title: 'NVIDIA trimestrale', detail: '18% di Semiconduttori', link: '/agent/widgets/nvidia' },
    { day: 'MER', dayTone: 'primary', title: 'Inflazione USA', detail: 'CPI di novembre', link: '/agent/news' },
  ] satisfies NextWeekEvent[],
};
