import type { ShapeName } from '../../../shared/ui/shape/shape-paths';
import type { MuTextTone, MuTone } from '../../../shared/ui/tone/tone';

/** 7.1 Agente — mock data for the "Attività" tab. */

export interface AgentStatus {
  readonly overline: string;
  readonly title: string;
  readonly icon: string;
}

export interface AgentMetric {
  readonly icon: string;
  readonly label: string;
  readonly value: string;
}

export interface AgentBudget {
  readonly spent: number;
  readonly limit: number;
}

export interface AgentTodayRun {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly time: string;
  readonly status: 'done' | 'later';
  readonly icon: string;
  readonly shape: ShapeName;
  readonly tone: MuTone;
  /** Router link of the row. */
  readonly link: string;
}

export interface AgentAutomation {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly icon: string;
  readonly shape: ShapeName;
  readonly enabled: boolean;
}

export const AGENT_A_STATUS: AgentStatus = {
  overline: 'In pausa · sveglia alle 18:30',
  title: 'Chiusura borsa USA: controlla gli ETF tematici',
  icon: 'bedtime',
};

export const AGENT_A_METRICS: readonly AgentMetric[] = [
  { icon: 'alarm', label: 'Sveglie oggi', value: '4' },
  { icon: 'newspaper', label: 'Fonti lette', value: '37' },
  { icon: 'description', label: 'Report', value: '1' },
];

export const AGENT_A_BUDGET: AgentBudget = { spent: 0.42, limit: 3 };

export const AGENT_A_TODAY: readonly AgentTodayRun[] = [
  {
    id: 'morning',
    title: 'Report del mattino',
    detail: 'Pianificata · 12 fonti · 41 s',
    time: '07:00',
    status: 'done',
    icon: 'wb_sunny',
    shape: 'cookie',
    tone: 'success',
    link: '/agent/reports/morning',
  },
  {
    id: '1014',
    title: 'Bitcoin −5% in 4 ore',
    detail: 'Trigger prezzo · notifica inviata',
    time: '10:14',
    status: 'done',
    icon: 'bolt',
    shape: 'square',
    tone: 'warning',
    link: '/agent/runs/1014',
  },
  {
    id: '1415',
    title: 'BCE: decisione sui tassi',
    detail: 'Si è programmato da solo ieri',
    time: '14:15',
    status: 'done',
    icon: 'account_balance',
    shape: 'circle',
    tone: 'primary',
    link: '/agent/runs/1014',
  },
  {
    id: '1830',
    title: 'Chiusura mercati USA',
    detail: 'In attesa',
    time: '18:30',
    status: 'later',
    icon: 'schedule',
    shape: 'gem',
    tone: 'neutral',
    link: '/agent/runs/1014',
  },
  {
    id: 'weekly',
    title: 'Briefing settimanale',
    detail: 'Pianificata',
    time: 'Dom 09:00',
    status: 'later',
    icon: 'event',
    shape: 'leaf',
    tone: 'neutral',
    link: '/agent/reports/weekly',
  },
];

export const AGENT_A_RUN_STATUS: Record<AgentTodayRun['status'], { label: string; tone: MuTextTone }> = {
  done: { label: 'Fatto', tone: 'success' },
  later: { label: 'Dopo', tone: 'variant' },
};

export const AGENT_A_AUTOMATIONS: readonly AgentAutomation[] = [
  { id: 'morning', title: 'Report del mattino', detail: 'Ogni giorno 07:00', icon: 'wb_sunny', shape: 'circle', enabled: true },
  { id: 'news', title: 'Notizie sui miei asset', detail: 'Ogni 2 ore, solo se rilevanti', icon: 'newspaper', shape: 'gem', enabled: true },
  { id: 'volatility', title: 'Allarme volatilità', detail: 'Movimenti oltre ±5%', icon: 'bolt', shape: 'leaf', enabled: true },
  { id: 'reminder', title: 'Promemoria aggiornamento', detail: 'Dopo 30 giorni senza dati', icon: 'update', shape: 'flower', enabled: true },
  { id: 'opportunities', title: 'Cerca opportunità', detail: 'Ogni lunedì', icon: 'travel_explore', shape: 'pill', enabled: false },
];
