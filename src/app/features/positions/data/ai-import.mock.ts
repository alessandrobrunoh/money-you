/** 3.7 Importa con AI — rows recognised in "kraken_portfolio.png". */

export interface RecognisedRow {
  id: string;
  name: string;
  unit: string;
  /** Quantity read from the screenshot. */
  quantity: number;
  /** Quantity currently stored for the position. */
  previousQuantity: number;
  /** Value read from the screenshot. */
  value: number;
  /** Value currently stored for the position. */
  previousValue: number;
  /** Recognition confidence 0–100. */
  confidence: number;
  /** Quantity digits as printed ("0,0505"). */
  decimals: number;
}

/** Below this confidence a row needs a manual check and starts unselected. */
export const CONFIDENCE_THRESHOLD = 90;

export const IMPORT_FILE = {
  name: 'kraken_portfolio.png',
  platformId: 'kraken',
  platform: 'Kraken',
  /** Platform total before the import. */
  previousTotal: 786.4,
  lastUpdate: '1 nov',
};

export const RECOGNISED_ROWS: readonly RecognisedRow[] = [
  { id: 'btc', name: 'Bitcoin', unit: 'BTC', quantity: 0.0505, previousQuantity: 0.0495, value: 547.93, previousValue: 537.08, confidence: 99, decimals: 4 },
  { id: 'eth', name: 'Ethereum', unit: 'ETH', quantity: 0.042, previousQuantity: 0.042, value: 149.8, previousValue: 149.8, confidence: 98, decimals: 3 },
  { id: 'sol', name: 'Solana', unit: 'SOL', quantity: 0.45, previousQuantity: 0.45, value: 62.1, previousValue: 62.1, confidence: 97, decimals: 2 },
  { id: 'link', name: 'Chainlink', unit: 'LINK', quantity: 2.8, previousQuantity: 2.8, value: 37.42, previousValue: 37.42, confidence: 71, decimals: 1 },
];
