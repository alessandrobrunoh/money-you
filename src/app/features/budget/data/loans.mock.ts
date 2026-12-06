export interface Loan {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  /** Amount borrowed, €. */
  readonly principal: number;
  /** Residual debt today, €. */
  readonly residual: number;
  /** Monthly instalment, €. */
  readonly instalment: number;
  /** Nominal annual rate (%). */
  readonly tan: number;
  /** Effective annual rate incl. fees (%). */
  readonly taeg: number;
  readonly totalInstalments: number;
  readonly paidInstalments: number;
  readonly lastInstalmentLabel: string;
  /** Interest already paid / still to pay over the whole plan, €. */
  readonly interestPaid: number;
  readonly interestRemaining: number;
  /** Next instalment dates (day 15 of each month). */
  readonly nextDates: readonly string[];
  /** Agent suggestion: prepay this amount now. */
  readonly prepayment: { readonly amount: number; readonly savedInterest: number; readonly monthsEarlier: number };
  readonly autopayAccount: string;
}

export const LOANS: Readonly<Record<string, Loan>> = {
  auto: {
    id: 'auto',
    title: 'Finanziamento auto',
    subtitle: 'Banca · tasso fisso',
    principal: 12000,
    residual: 7540,
    instalment: 210,
    tan: 4.9,
    taeg: 5.6,
    totalInstalments: 60,
    paidInstalments: 22,
    lastInstalmentLabel: '15 gen 2030',
    interestPaid: 462,
    interestRemaining: 744,
    nextDates: ['15 dic 2026', '15 gen 2027', '15 feb 2027'],
    prepayment: { amount: 2000, savedInterest: 312, monthsEarlier: 10 },
    autopayAccount: 'Revolut',
  },
};

export const DEFAULT_LOAN_ID = 'auto';

export interface Instalment {
  readonly date: string;
  readonly capital: number;
  readonly interest: number;
  readonly total: number;
}

/** French amortisation: split of the next instalments into capital and interest. */
export function nextInstalments(loan: Loan): Instalment[] {
  const r = loan.tan / 100 / 12;
  let residual = loan.residual;
  return loan.nextDates.map((date) => {
    const interest = Math.round(residual * r);
    const capital = loan.instalment - interest;
    residual -= capital;
    return { date, capital, interest, total: loan.instalment };
  });
}

/** Months still needed to repay `residual` with a fixed instalment (French amortisation). */
export function monthsToRepay(residual: number, instalment: number, tan: number): number {
  if (residual <= 0) return 0;
  const r = tan / 100 / 12;
  if (r === 0) return residual / instalment;
  return -Math.log(1 - (r * residual) / instalment) / Math.log(1 + r);
}

/** Effect of prepaying `amount` today: interest saved and months gained (same instalment). */
export function prepaymentEffect(loan: Loan, amount: number): { savedInterest: number; monthsEarlier: number } {
  const before = monthsToRepay(loan.residual, loan.instalment, loan.tan);
  const after = monthsToRepay(Math.max(0, loan.residual - amount), loan.instalment, loan.tan);
  const interestBefore = before * loan.instalment - loan.residual;
  const interestAfter = after * loan.instalment - Math.max(0, loan.residual - amount);
  return { savedInterest: Math.max(0, interestBefore - interestAfter), monthsEarlier: Math.floor(before - after) };
}
