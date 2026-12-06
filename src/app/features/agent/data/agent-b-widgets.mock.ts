/** One ETF of the look-through breakdown (7.13). */
export interface ExposureRow {
  name: string;
  ticker: string;
  /** Weight of the stock inside the ETF, %. */
  weight: number;
  /** Euro exposure through this ETF. */
  value: number;
  color: string;
}

/** A custom widget the agent built to answer a question (7.13). */
export interface CustomWidget {
  id: string;
  question: string;
  answer: string;
  /** Stock the widget looks through ETFs for. */
  stock: string;
  rows: ExposureRow[];
  /** Scenario slider range, %. */
  scenarioMin: number;
  scenarioMax: number;
  scenarioDefault: number;
  /** Monthly contribution used for the comparison in the callout. */
  monthlyContribution: number;
}

export const CUSTOM_WIDGETS: Record<string, CustomWidget> = {
  nvidia: {
    id: 'nvidia',
    question: 'Quanto sono esposto a NVIDIA prima della trimestrale?',
    answer: 'Non hai azioni NVIDIA dirette, ma è dentro 3 dei tuoi ETF. Ti ho preparato una vista:',
    stock: 'NVIDIA',
    rows: [
      { name: 'Semiconduttori', ticker: 'SMH', weight: 18.4, value: 88, color: 'var(--mu-primary)' },
      { name: 'FTSE All-World', ticker: 'VWCE', weight: 4.6, value: 239, color: 'var(--mu-primary-light)' },
      { name: 'Space', ticker: 'UFO', weight: 2.4, value: 8, color: 'var(--mu-tertiary)' },
      { name: 'Cybersecurity', ticker: 'ISPY', weight: 0, value: 0, color: 'var(--mu-surface-container-highest)' },
      { name: 'Smart Grid', ticker: 'GRID', weight: 0, value: 0, color: 'var(--mu-surface-container-highest)' },
    ],
    scenarioMin: -20,
    scenarioMax: 20,
    scenarioDefault: -8,
    monthlyContribution: 1000,
  },
};

export const DEFAULT_WIDGET_ID = 'nvidia';
