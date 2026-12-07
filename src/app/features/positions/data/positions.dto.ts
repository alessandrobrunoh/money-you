/**
 * JSON shapes of the catalog (`/platforms`, `/instruments`) and portfolio (`/accounts/{id}/connections`,
 * `/holdings/{id}`, `/transactions`, `/imports`) endpoints used by the positions area.
 * Source of truth: `backend/crates/api/src/routes/{catalog,portfolio}`.
 */
import { HoldingDto } from '../../../core/data/portfolio.models';

export type PlatformKindDto = 'bank' | 'broker' | 'exchange' | 'wallet' | 'pension' | 'other';
export type ConnectionMethod = 'api_key' | 'psd2' | 'csv' | 'screenshot_ai' | 'manual' | 'wallet';
export type ConnectionStatus = 'active' | 'syncing' | 'error' | 'expired' | 'disconnected';
export type InstrumentKindDto = 'etf' | 'etc' | 'stock' | 'crypto' | 'bond' | 'fund' | 'cash';
export type HoldingKind = HoldingDto['kind'];
export type TxKind =
  | 'buy'
  | 'sell'
  | 'pac'
  | 'gift'
  | 'deposit'
  | 'withdrawal'
  | 'interest'
  | 'dividend'
  | 'fee'
  | 'tax'
  | 'value_update'
  | 'transfer_in'
  | 'transfer_out';

export interface PlatformDto {
  id: string;
  slug: string;
  name: string;
  kind: PlatformKindDto;
  integrationMethods: ConnectionMethod[];
  initials: string;
  /** Tone name: `primary`, `secondary`, `tertiary`, `warning`, `inverse`. */
  color: string;
  /** Added by the user (`POST /platforms`): it can be renamed and deleted. Standard catalogue rows are `false`. */
  custom: boolean;
}

/** Body of `POST /platforms`. */
export interface CreatePlatformBody {
  name: string;
  kind: PlatformKindDto;
  /** Tone name, see {@link PlatformDto.color}. */
  color?: string;
}

/** Body of `PATCH /platforms/{id}` (custom platforms only). */
export type UpdatePlatformBody = Partial<CreatePlatformBody>;

export interface ConnectionDto {
  id: string;
  platform: PlatformDto | null;
  platformId: string;
  method: ConnectionMethod;
  status: ConnectionStatus;
  hasCredentials: boolean;
  verifiedReadOnly: boolean;
  lastSyncAt: string | null;
  consentExpiresAt: string | null;
  /** Whole days until the PSD2 consent expires (negative once expired). */
  consentDaysLeft: number | null;
  holdings: number;
  createdAt: string;
}

export interface QuoteDto {
  price: number;
  changePctDay: number;
  asOf: string;
}

export interface InstrumentDto {
  id: string;
  name: string;
  isin: string | null;
  ticker: string;
  kind: InstrumentKindDto;
  currency: string;
  terPct: number | null;
  distribution: 'acc' | 'dist' | null;
  defaultCategory: string | null;
  /** `standard`, `government_bond`, `crypto`. */
  taxRegime: string;
  quote: QuoteDto | null;
}

export interface PriceSeriesDto {
  instrumentId: string;
  from: string;
  to: string;
  bars: { day: string; close: number }[];
}

export interface TransactionDto {
  id: string;
  holdingId: string;
  holdingName: string | null;
  kind: TxKind;
  tradeDate: string;
  quantity: number | null;
  unitPrice: number | null;
  amount: number;
  fees: number;
  taxes: number;
  note: string | null;
  source: string;
  externalId: string | null;
  reversalOf: string | null;
  reversedBy: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** `POST /transactions`: the entry and the holding state after the replay. */
export interface RecordedDto {
  transaction: TransactionDto;
  holding: { id: string; quantity: number | null; avgPrice: number | null; balance: number | null; manualValue: number | null };
}

export interface TransactionPageDto {
  items: TransactionDto[];
  nextCursor: string | null;
}

/** `GET /accounts/{a}/holdings/{id}`: the holding plus its 20 most recent transactions. */
export interface HoldingDetailDto extends HoldingDto {
  instrument: (NonNullable<HoldingDto['instrument']> & { terPct: number | null; taxRegime: string }) | null;
  recentTransactions: TransactionDto[];
}

export interface CreateHoldingBody {
  kind: HoldingKind;
  name?: string;
  categoryId?: string;
  platformId?: string;
  connectionId?: string;
  instrumentId?: string;
  location?: string;
  quantity?: number;
  avgPrice?: number;
  openedOn?: string;
  balance?: number;
  manualValue?: number;
  interestRate?: number;
}

export interface UpdateHoldingBody {
  name?: string;
  categoryId?: string;
  location?: string;
  platformId?: string | null;
  interestRate?: number | null;
  manualValue?: number;
  balance?: number;
}

export interface CreateTransactionBody {
  holdingId: string;
  kind: TxKind;
  tradeDate?: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
  fees?: number;
  taxes?: number;
  note?: string;
}

/** One row read by the client (CSV parser or on-device AI) for `POST /imports`. */
export interface ImportRowInput {
  raw?: Record<string, unknown>;
  parsed: {
    holdingId?: string;
    instrumentId?: string;
    categoryId?: string;
    name?: string;
    kind?: TxKind;
    tradeDate?: string;
    quantity?: number;
    unitPrice?: number;
    amount?: number;
    fees?: number;
    externalId?: string;
  };
  /** 0–1. */
  confidence: number;
}

export interface ImportDto {
  id: string;
  source: 'csv' | 'screenshot_ai';
  fileName: string;
  platformId: string | null;
  status: 'pending' | 'confirmed' | 'rejected';
  createdAt: string;
  rows: { id: string; raw: unknown; parsed: ImportRowInput['parsed']; confidence: number; needsReview: boolean; status: string }[];
  transactionIds?: string[];
  /** What the CSV parser detected (only in the response of `POST /imports/csv`). */
  csv?: CsvDetectionDto;
}

/** `routes/portfolio/csv_parse.rs` `Detection`. */
export interface CsvDetectionDto {
  delimiter: string;
  decimalComma: boolean;
  dateFormat: string | null;
  headerLine: number;
  /** Understood field → header of the file. */
  columns: Partial<Record<'date' | 'isin' | 'ticker' | 'name' | 'quantity' | 'price' | 'amount' | 'fees' | 'kind', string>>;
  unmappedColumns: string[];
}

/** `raw` of a row created by `POST /imports/csv`. */
export interface CsvRowRaw {
  /** 1-based line in the file. */
  line: number;
  fields: Record<string, string>;
  /** How the instrument was matched to the catalog; `none` rows cannot be confirmed. */
  matchedBy: 'isin' | 'ticker' | 'name' | 'none';
  /** Fields the parser had to guess (`date`, `kind`, `quantity`). */
  inferred: string[];
  warnings: string[];
  /** Same operation already imported. */
  duplicate: boolean;
}

/** Body of `POST /accounts/{a}/imports/csv` (content at most 2 MB). */
export interface CsvImportBody {
  fileName: string;
  platformId?: string;
  content: string;
}
