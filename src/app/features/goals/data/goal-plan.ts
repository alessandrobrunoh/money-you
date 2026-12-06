import { formatNumber } from '../../../shared/format';
import { MOCK_TODAY, PLAN_MONTHLY } from './goals.mock';

export const MONTHS_SHORT = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
export const MONTHS_LONG = [
  'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno',
  'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre',
];

/** A calendar month (`month` 0–11). */
export interface YearMonth {
  year: number;
  month: number;
}

const DAY = 86_400_000;
const AVG_MONTH_DAYS = 30.4375;

export function addMonths(ym: YearMonth, n: number): YearMonth {
  const total = ym.year * 12 + ym.month + n;
  return { year: Math.floor(total / 12), month: total % 12 };
}

/** "ago 2027" */
export function shortMonth(ym: YearMonth): string {
  return `${MONTHS_SHORT[ym.month]} ${ym.year}`;
}

/** "luglio 2027" */
export function longMonth(ym: YearMonth): string {
  return `${MONTHS_LONG[ym.month]} ${ym.year}`;
}

/** Parses an Italian amount typed by the user ("3.000", "2.500,50", "3000 €"). */
export function parseAmount(text: string): number | null {
  const clean = text.replace(/[€\s]/g, '').replace(/\./g, '').replace(',', '.');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Outcome of a savings plan towards a goal (6.2 summary callout). */
export interface GoalPlan {
  /** Month the target is reached, `null` when monthly is 0. */
  arrival: YearMonth | null;
  /** Months between arrival and deadline (positive = early, negative = late). */
  monthsEarly: number;
  /** Minimum monthly amount to make the deadline. */
  minMonthly: number;
  /** Time to target as % of time to deadline (capped at 100). */
  progress: number;
  onTime: boolean;
  title: string;
  text: string;
}

export function planGoal(amount: number, monthly: number, deadline: YearMonth, today: Date = MOCK_TODAY): GoalPlan {
  const deadlineEnd = new Date(deadline.year, deadline.month + 1, 0);
  const monthsToDeadline = Math.max(0.5, (deadlineEnd.getTime() - today.getTime()) / DAY / AVG_MONTH_DAYS);
  const minMonthly = Math.round(amount / monthsToDeadline);
  const planRest = `il resto dei versamenti al piano scende da ${formatNumber(PLAN_MONTHLY)} a ${formatNumber(Math.max(0, PLAN_MONTHLY - monthly))} €.`;

  if (monthly <= 0 || amount <= 0) {
    return {
      arrival: null,
      monthsEarly: 0,
      minMonthly,
      progress: 0,
      onTime: false,
      title: 'Scegli quanto accantonare',
      text: `Senza un accantonamento mensile l'obiettivo non si muove. Ti servono almeno ${formatNumber(minMonthly)} €/mese per arrivarci entro ${shortMonth(deadline)}.`,
    };
  }

  const monthsNeeded = amount / monthly;
  const whole = Math.floor(monthsNeeded);
  const at = new Date(today.getFullYear(), today.getMonth() + whole, today.getDate());
  at.setTime(at.getTime() + (monthsNeeded - whole) * AVG_MONTH_DAYS * DAY);
  const arrival = { year: at.getFullYear(), month: at.getMonth() };
  const monthsEarly = deadline.year * 12 + deadline.month - (arrival.year * 12 + arrival.month);
  const onTime = monthsEarly >= 0;

  const when =
    monthsEarly === 0
      ? 'Proprio nel mese della scadenza.'
      : monthsEarly === 1
        ? 'Un mese prima della scadenza.'
        : monthsEarly > 1
          ? `${monthsEarly} mesi prima della scadenza.`
          : monthsEarly === -1
            ? 'Un mese dopo la scadenza.'
            : `${-monthsEarly} mesi dopo la scadenza.`;

  return {
    arrival,
    monthsEarly,
    minMonthly,
    progress: Math.min(100, (monthsNeeded / monthsToDeadline) * 100),
    onTime,
    title: `Ci arrivi a ${longMonth(arrival)}`,
    text: onTime
      ? `${when} Ti servono almeno ${formatNumber(minMonthly)} €/mese; ${planRest}`
      : `${when} Ti servono almeno ${formatNumber(minMonthly)} €/mese: alza l'accantonamento o sposta la scadenza.`,
  };
}

/** Months from the mock "today" to a deadline, as shown under "Scadenza" ("20 mesi"). */
export function monthsUntil(deadline: YearMonth, today: Date = MOCK_TODAY): number {
  return Math.max(0, deadline.year * 12 + deadline.month - (today.getFullYear() * 12 + today.getMonth()));
}
