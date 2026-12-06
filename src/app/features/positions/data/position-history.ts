/**
 * Value and paid-in series of one holding for the 3.4 chart, rebuilt from its transactions and the instrument's
 * daily closes (`GET /instruments/{id}/prices`). No per-holding history endpoint exists, so the replay mirrors
 * the server rules of `domain/position.rs` (reversed pairs dropped, value updates reset cash balances).
 */
import { HoldingDto } from '../../../core/data/portfolio.models';
import { isoDay, parseDay } from './dates';
import { TransactionDto, TxKind } from './positions.dto';

export type ChartRange = '3m' | '1a' | 'tutto';

export interface RangeSeries {
  /** Market value over time. */
  valore: number[];
  /** Cumulative money paid in (empty for current accounts). */
  versato: number[];
}

const POINTS: Record<ChartRange, number> = { '3m': 10, '1a': 12, tutto: 12 };

const RAISES: readonly TxKind[] = ['buy', 'pac', 'gift', 'transfer_in'];
const LOWERS: readonly TxKind[] = ['sell', 'transfer_out'];
const INFLOWS: readonly TxKind[] = ['deposit', 'interest', 'dividend', 'transfer_in'];
const OUTFLOWS: readonly TxKind[] = ['withdrawal', 'fee', 'tax', 'transfer_out'];
/** Earnings: part of a deposit's value, not of what was paid in. */
const EARNINGS: readonly TxKind[] = ['interest', 'dividend'];

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Transactions that count, oldest first: reversed entries and their reversals are dropped. */
export function effectiveTransactions(txs: readonly TransactionDto[]): TransactionDto[] {
  return txs
    .filter((t) => !t.reversedBy && !t.reversalOf)
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.createdAt.localeCompare(b.createdAt));
}

/** First day of the range: 3 months / 1 year back, or the first transaction ("Tutto"). */
export function rangeStart(range: ChartRange, firstDay: string | null, today = new Date()): string {
  const start = new Date(today);
  if (range === '3m') start.setMonth(start.getMonth() - 3);
  else start.setFullYear(start.getFullYear() - 1);
  const back = isoDay(start);
  if (range === 'tutto') return firstDay && firstDay < back ? firstDay : back;
  return firstDay && firstDay > back ? firstDay : back;
}

function sampleDays(from: string, n: number, today = new Date()): string[] {
  const a = parseDay(from).getTime();
  const b = parseDay(isoDay(today)).getTime();
  if (b <= a) return [isoDay(today), isoDay(today)];
  return Array.from({ length: n }, (_, i) => isoDay(new Date(a + ((b - a) * i) / (n - 1))));
}

/** Close on `day`: the last bar on or before it, else the first one after. */
function closeOn(bars: readonly { day: string; close: number }[], day: string, fallback: number): number {
  let found: number | undefined;
  for (const bar of bars) {
    if (bar.day > day) break;
    found = bar.close;
  }
  return found ?? bars[0]?.close ?? fallback;
}

/** Quantity and paid-in of a security at the end of `day`. */
function securityAt(txs: readonly TransactionDto[], day: string): { qty: number; paid: number } {
  let qty = 0;
  let paid = 0;
  for (const t of txs) {
    if (t.tradeDate > day) break;
    const q = t.quantity ?? 0;
    if (RAISES.includes(t.kind)) {
      qty += q;
      paid += t.amount + t.fees;
    } else if (LOWERS.includes(t.kind)) {
      qty -= q;
      paid -= t.amount;
    }
  }
  return { qty, paid };
}

/** Balance (or manual value) and paid-in of a cash, deposit or manual holding at the end of `day`. */
function balanceAt(txs: readonly TransactionDto[], day: string): { value: number; paid: number } {
  let value = 0;
  let paid = 0;
  for (const t of txs) {
    if (t.tradeDate > day) break;
    const net = t.amount - t.fees - t.taxes;
    if (t.kind === 'value_update') {
      value = t.amount;
      paid = t.amount;
    } else if (INFLOWS.includes(t.kind)) {
      value += net;
      if (!EARNINGS.includes(t.kind)) paid += net;
    } else if (OUTFLOWS.includes(t.kind)) {
      value -= t.amount + t.fees + t.taxes;
      paid -= t.amount + t.fees + t.taxes;
    }
  }
  return { value, paid };
}

/**
 * Series for one range. The last point always equals the holding's current value (the server's valuation),
 * and current accounts have no paid-in line.
 */
export function buildSeries(
  holding: HoldingDto,
  txs: readonly TransactionDto[],
  bars: readonly { day: string; close: number }[],
  range: ChartRange,
): RangeSeries {
  const effective = effectiveTransactions(txs);
  const days = sampleDays(rangeStart(range, effective[0]?.tradeDate ?? null), POINTS[range]);
  let valore: number[];
  let versato: number[];
  if (holding.kind === 'security') {
    const fallback = holding.price ?? holding.avgPrice ?? 0;
    const points = days.map((d) => ({ ...securityAt(effective, d), close: closeOn(bars, d, fallback) }));
    valore = points.map((p) => round2(p.qty * p.close));
    versato = points.map((p) => round2(p.paid));
    if (holding.cost !== null) versato[versato.length - 1] = holding.cost;
  } else {
    const points = days.map((d) => balanceAt(effective, d));
    valore = points.map((p) => round2(p.value));
    versato = holding.kind === 'deposit' ? points.map((p) => round2(p.paid)) : [];
  }
  valore[valore.length - 1] = holding.value;
  return { valore, versato };
}
