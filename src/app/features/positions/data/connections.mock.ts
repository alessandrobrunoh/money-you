/** 3.1 Collegamenti — connected platforms and their state. */

export interface ApiPermission {
  label: string;
  granted: boolean;
}

export const KRAKEN_CONNECTION = {
  name: 'Kraken',
  detail: 'Chiave API · sola lettura',
  lastSync: '4 min fa',
  permissions: [
    { label: 'Vedere saldi e storico', granted: true },
    { label: 'Fare ordini', granted: false },
    { label: 'Prelevare fondi', granted: false },
  ] satisfies ApiPermission[],
};

export const REVOLUT_CONNECTION = {
  name: 'Revolut',
  detail: 'Open banking · PSD2',
  /** PSD2 consent lasts 180 days. */
  consentDays: 180,
  consentElapsed: 157,
};

export const TRADE_REPUBLIC_CONNECTION = {
  name: 'Trade Republic',
  detail: 'Import manuale',
  daysSinceImport: 34,
};
