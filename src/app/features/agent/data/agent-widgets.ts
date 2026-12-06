/**
 * 7.13 custom widget definitions. Local fallback: the API has no endpoint for agent-built widgets
 * (`/agent/widgets/{id}`) nor ETF look-through weights, so the definition lives here; the euro values are computed
 * from the active account's holdings (`/accounts/{id}/holdings`, already priced from the catalog quotes).
 */

/** One ETF of the look-through breakdown. */
export interface LookThroughRow {
  name: string;
  ticker: string;
  /** Weight of the stock inside the ETF, %. */
  weight: number;
  color: string;
}

/** A custom widget the agent built to answer a question. */
export interface WidgetDefinition {
  id: string;
  question: string;
  /** Stock the widget looks through ETFs for. */
  stock: string;
  /** Its ticker, to find a direct holding. */
  stockTicker: string;
  rows: LookThroughRow[];
  /** Scenario slider range, %. */
  scenarioMin: number;
  scenarioMax: number;
  scenarioDefault: number;
}

export const WIDGET_DEFINITIONS: Record<string, WidgetDefinition> = {
  nvidia: {
    id: 'nvidia',
    question: 'Quanto sono esposto a NVIDIA prima della trimestrale?',
    stock: 'NVIDIA',
    stockTicker: 'NVDA',
    rows: [
      { name: 'Semiconduttori', ticker: 'SMH', weight: 18.4, color: 'var(--mu-primary)' },
      { name: 'FTSE All-World', ticker: 'VWCE', weight: 4.6, color: 'var(--mu-primary-light)' },
      { name: 'Space', ticker: 'UFO', weight: 2.4, color: 'var(--mu-tertiary)' },
      { name: 'Cybersecurity', ticker: 'ISPY', weight: 0, color: 'var(--mu-surface-container-highest)' },
      { name: 'Smart Grid', ticker: 'GRID', weight: 0, color: 'var(--mu-surface-container-highest)' },
    ],
    scenarioMin: -20,
    scenarioMax: 20,
    scenarioDefault: -8,
  },
};

export const DEFAULT_WIDGET_ID = 'nvidia';
