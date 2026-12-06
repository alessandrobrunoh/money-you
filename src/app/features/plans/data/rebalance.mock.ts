/** Mock data for 4.6 Ribilancia: December deposit used to rebalance instead of the standard plan. */
import type { MuTone } from '../../../shared/ui/tone/tone';
import type { ShapeName } from '../../../shared/ui/shape/shape-paths';

export type RebalanceMode = 'buy' | 'sell';

export interface RebalanceAction {
  id: string;
  label: string;
  /** Euro; negative = sale. */
  amount: number;
}

export interface RebalancePlatform {
  id: string;
  name: string;
  initials: string;
  shape: ShapeName;
  tone: MuTone;
  actions: RebalanceAction[];
}

export interface RebalanceScenario {
  /** Plan adherence score after executing. */
  after: number;
  note: string;
  platforms: RebalancePlatform[];
}

export const REBALANCE_AMOUNT = 1000;
export const REBALANCE_SCORE_NOW = 94;

const TRADE_REPUBLIC = { id: 'tr', name: 'Trade Republic', initials: 'T', shape: 'flower', tone: 'primary' } as const;
const REVOLUT = { id: 'revolut', name: 'Revolut', initials: 'R', shape: 'square', tone: 'inverse' } as const;
const KRAKEN = { id: 'kraken', name: 'Kraken', initials: 'K', shape: 'cookie', tone: 'tertiary' } as const;

export const REBALANCE_SCENARIOS: Record<RebalanceMode, RebalanceScenario> = {
  buy: {
    after: 99,
    note: 'Crypto resta al 6,3% finché i nuovi versamenti non la diluiscono: niente vendite, niente tasse.',
    platforms: [
      {
        ...TRADE_REPUBLIC,
        actions: [
          { id: 'tr-ftse', label: 'Compra FTSE All-World', amount: 520 },
          { id: 'tr-space', label: 'Compra Space Economy', amount: 40 },
          { id: 'tr-grid', label: 'Compra Smart Grid', amount: 30 },
        ],
      },
      {
        ...REVOLUT,
        actions: [
          { id: 'rv-save', label: 'Compra Risparmio Revolut', amount: 230 },
          { id: 'rv-spese', label: 'Compra Spese mensili', amount: 160 },
        ],
      },
      { ...KRAKEN, actions: [{ id: 'kr-trading', label: 'Compra Trading', amount: 20 }] },
    ],
  },
  sell: {
    after: 100,
    note: 'Vendendo € 290 di crypto torni subito al target, ma paghi circa € 38 di tasse sulle plusvalenze.',
    platforms: [
      {
        ...TRADE_REPUBLIC,
        actions: [
          { id: 'tr-ftse', label: 'Compra FTSE All-World', amount: 700 },
          { id: 'tr-space', label: 'Compra Space Economy', amount: 60 },
          { id: 'tr-grid', label: 'Compra Smart Grid', amount: 40 },
        ],
      },
      {
        ...REVOLUT,
        actions: [
          { id: 'rv-save', label: 'Compra Risparmio Revolut', amount: 270 },
          { id: 'rv-spese', label: 'Compra Spese mensili', amount: 160 },
        ],
      },
      {
        ...KRAKEN,
        actions: [
          { id: 'kr-btc', label: 'Vendi Bitcoin', amount: -210 },
          { id: 'kr-eth', label: 'Vendi Ethereum', amount: -80 },
          { id: 'kr-trading', label: 'Compra Trading', amount: 60 },
        ],
      },
    ],
  },
};
