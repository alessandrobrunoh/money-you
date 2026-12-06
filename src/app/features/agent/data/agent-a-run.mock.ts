import type { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** 7.4 Esecuzione dell'agente — mock runs by id. */

export interface RunStep {
  readonly title: string;
  readonly detail: string;
  readonly duration: string;
  readonly icon: string;
  readonly shape: ShapeName;
  /** Highlighted (filled primary) step, e.g. the final reschedule. */
  readonly highlight?: boolean;
}

export interface RunSource {
  readonly initial: string;
  readonly shape: ShapeName;
  readonly title: string;
  readonly meta: string;
}

export interface AgentRun {
  readonly id: string;
  readonly time: string;
  readonly trigger: string;
  readonly triggerIcon: string;
  readonly automation: string;
  readonly duration: string;
  readonly steps: readonly RunStep[];
  readonly conclusion: string;
  readonly sources: readonly RunSource[];
  readonly cost: string;
}

const RUN_1014: AgentRun = {
  id: '1014',
  time: '10:14',
  trigger: 'Bitcoin −5,2% in 4 ore',
  triggerIcon: 'bolt',
  automation: 'Allarme volatilità',
  duration: '38 s',
  steps: [
    { title: 'Ha letto i prezzi', detail: 'BTC 10.285 € · ETH 3.402 € · 4 exchange', duration: '0,8 s', icon: 'monitoring', shape: 'cookie' },
    { title: 'Ha cercato notizie', detail: '“bitcoin crollo oggi” · 14 risultati, 3 tenuti', duration: '6,1 s', icon: 'search', shape: 'square' },
    { title: 'Ha letto le fonti', detail: 'Reuters, CoinDesk, Il Sole 24 Ore', duration: '18,4 s', icon: 'menu_book', shape: 'circle' },
    { title: "Ha calcolato l'impatto", detail: '−€ 28 sul portafoglio · crypto ora 6,0%', duration: '0,3 s', icon: 'calculate', shape: 'gem' },
    { title: 'Ha deciso', detail: 'Niente panico: notifica + nota nel report', duration: '4,2 s', icon: 'gavel', shape: 'leaf' },
    {
      title: 'Si è riprogrammato',
      detail: 'Ricontrolla alle 16:00 se scende sotto 9.800 €',
      duration: '0,1 s',
      icon: 'alarm',
      shape: 'flower',
      highlight: true,
    },
  ],
  conclusion:
    "Il calo segue le prese di profitto dopo il massimo di novembre, non c'è una notizia negativa specifica. Il tuo piano non richiede azioni: la crypto resta sopra target anche dopo il calo.",
  sources: [
    { initial: 'R', shape: 'cookie', title: 'Bitcoin slides as traders lock in gains', meta: 'Reuters · 2 h fa' },
    { initial: 'C', shape: 'square', title: 'Liquidazioni da 400M sui futures', meta: 'CoinDesk · 3 h fa' },
    { initial: 'I', shape: 'circle', title: 'Cripto, perché scendono oggi', meta: 'Il Sole 24 Ore · 1 h fa' },
  ],
  cost: 'Costo: € 0,03 · modello cloud anonimizzato',
};

export const AGENT_A_RUNS: Record<string, AgentRun> = { [RUN_1014.id]: RUN_1014 };

/** Run for a route id (unknown ids fall back to the 10:14 run of the mockup). */
export function agentARun(id: string | null | undefined): AgentRun {
  return (id && AGENT_A_RUNS[id]) || RUN_1014;
}
