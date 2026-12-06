/**
 * 3.7 Importa con AI — LOCAL FALLBACK for the screenshot reader.
 *
 * CSV files are parsed by the server (`POST /accounts/{id}/imports/csv`), but no endpoint reads a screenshot yet
 * (`POST /accounts/{id}/imports` only takes rows already parsed by the client). These rows stand in for what a
 * screenshot reader would return for "kraken_portfolio.png"; the review, the corrections and the save go through
 * the real `/imports` + `/imports/{id}/confirm` endpoints.
 */

export interface SampleRow {
  ticker: string;
  name: string;
  /** Change read against the stored quantity, when the account already holds the asset on the platform. */
  delta: number;
  /** Quantity and unit price read when the asset is not held yet. */
  quantity: number;
  price: number;
  /** Recognition confidence 0–100. */
  confidence: number;
}

/** Below this confidence a row needs a manual check and starts unselected (the server's review threshold is 0.9). */
export const CONFIDENCE_THRESHOLD = 90;

export const SAMPLE_FILE = { name: 'kraken_portfolio.png', platformSlug: 'kraken' };

export const SAMPLE_ROWS: readonly SampleRow[] = [
  { ticker: 'BTC', name: 'Bitcoin', delta: 0.001, quantity: 0.0505, price: 10850, confidence: 99 },
  { ticker: 'ETH', name: 'Ethereum', delta: 0, quantity: 0.042, price: 3567, confidence: 98 },
  { ticker: 'SOL', name: 'Solana', delta: 0, quantity: 0.45, price: 138, confidence: 97 },
  { ticker: 'LINK', name: 'Chainlink', delta: 0, quantity: 2.8, price: 13.36, confidence: 71 },
];
