import { formatEuro, formatPercent } from '../../../shared/format';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/**
 * 5.6 Simulatore costi — projection computed client-side: the API has no simulator/projection endpoint for costs
 * (`domain/projection.rs` only serves goals). The inputs come from the API: portfolio value, the plan's monthly
 * amount, fund TER and stamp duty (`/taxes`), investment-related recurring costs, cash holdings.
 *
 * Model: monthly compounding with the contribution at the start of each month. Percentage costs (TER, stamp duty)
 * lower the monthly return; fixed monthly costs (broker fees, subscriptions) are taken out of the contribution;
 * the capital gains tax is paid on the gain at redemption. Inflation is not a cost: on request every value is shown
 * in today's euros.
 */

export interface SimInputs {
  readonly initial: number;
  readonly monthly: number;
  /** Gross annual return (%). */
  readonly rate: number;
  readonly years: number;
}

/** Return and horizon used until the user changes them. */
export const DEFAULT_RATE_PCT = 6;
export const DEFAULT_YEARS = 20;
/** Capital gains rate on ETFs and shares (%), `domain/tax.rs` STANDARD_RATE_PCT. */
export const GAINS_TAX_PCT = 26;
/** Yearly inflation for real values (%). */
export const INFLATION_PCT = 2;
/** TER of a broad, cheap ETF the "switch" scenario moves the most expensive fund to (%). */
export const CHEAP_TER_PCT = 0.2;
/** Yearly rate of a deposit account for the "conto deposito" scenario (%). */
export const DEPOSIT_RATE_PCT = 2.5;

/** What the simulator knows about the account's costs (from the API). */
export interface CostParams {
  /** Fund costs as a share of the portfolio per year (%). */
  readonly terPct: number;
  /** Stamp duty rate (%). */
  readonly stampPct: number;
  /** Broker and other investment fees, € per month. */
  readonly brokerMonthly: number;
  /** Investment-related subscriptions, € per month. */
  readonly subsMonthly: number;
  /** The most expensive fund, for the "switch to a cheaper ETF" scenario. */
  readonly topFund: { readonly name: string; readonly terPct: number; readonly value: number } | null;
  readonly portfolioValue: number;
  /** Cash on current accounts, for the "conto deposito" scenario. */
  readonly cash: number;
}

export type CostId = 'ter' | 'broker' | 'subs' | 'bollo' | 'tax';
export type ScenarioId = 'cheaper-etf' | 'cut-subs' | 'zero-pac' | 'deposit';

export interface IncludedCost {
  readonly id: CostId;
  readonly label: string;
  readonly valueLabel: string;
}

export interface Scenario {
  readonly id: ScenarioId;
  readonly label: string;
  readonly detail: string;
  readonly icon: string;
  readonly shape: ShapeName;
  /** Active by default. */
  readonly on: boolean;
  /** The scenario saves on this cost: no gain when the cost is not included. */
  readonly requires?: CostId;
}

/** The costs that apply to this account (fixed costs that are zero are left out). */
export function includedCosts(p: CostParams): IncludedCost[] {
  const costs: IncludedCost[] = [];
  if (p.terPct > 0) {
    // Fund costs over the whole portfolio, so lower than the funds' own average TER shown in 5.5.
    costs.push({ id: 'ter', label: 'TER ETF, sul patrimonio', valueLabel: `${formatPercent(p.terPct, { decimals: 2 })} / anno` });
  }
  if (p.brokerMonthly > 0) {
    costs.push({ id: 'broker', label: 'Commissioni broker', valueLabel: `${formatEuro(p.brokerMonthly, { decimals: 2 })} / mese` });
  }
  if (p.subsMonthly > 0) {
    costs.push({ id: 'subs', label: 'Abbonamenti', valueLabel: `${formatEuro(p.subsMonthly, { decimals: 2 })} / mese` });
  }
  costs.push(
    { id: 'bollo', label: 'Bollo', valueLabel: `${formatPercent(p.stampPct, { decimals: 2 })} / anno` },
    { id: 'tax', label: 'Tasse sul guadagno', valueLabel: `${GAINS_TAX_PCT}% al riscatto` },
  );
  return costs;
}

/** Inflation is not a cost: it is a separate switch that shows every value in today's euros. */
export const REAL_VALUES_LABEL = `In euro di oggi (inflazione ${formatPercent(INFLATION_PCT)} l'anno)`;

/** The "what if" scenarios that make sense for this account. */
export function scenariosFor(p: CostParams): Scenario[] {
  const out: Scenario[] = [];
  if (p.topFund && p.topFund.terPct > CHEAP_TER_PCT) {
    out.push({
      id: 'cheaper-etf',
      label: `Passa ${p.topFund.name} a un ETF più economico`,
      detail: `TER da ${formatPercent(p.topFund.terPct, { decimals: 2 })} a ${formatPercent(CHEAP_TER_PCT, { decimals: 2 })}`,
      icon: 'swap_horiz',
      shape: 'cookie',
      on: false,
      requires: 'ter',
    });
  }
  if (p.subsMonthly > 0) {
    out.push({
      id: 'cut-subs',
      label: 'Disdici gli abbonamenti',
      detail: `−${formatEuro(p.subsMonthly, { decimals: 2 })} al mese`,
      icon: 'content_cut',
      shape: 'square',
      on: false,
      requires: 'subs',
    });
  }
  if (p.brokerMonthly > 0) {
    out.push({
      id: 'zero-pac',
      label: 'Broker PAC a zero commissioni',
      detail: `−${formatEuro(p.brokerMonthly, { decimals: 2 })} al mese`,
      icon: 'shopping_cart',
      shape: 'circle',
      on: false,
      requires: 'broker',
    });
  }
  if (p.cash > 0) {
    out.push({
      id: 'deposit',
      label: 'Conto deposito al posto del CC',
      detail: `+${formatPercent(DEPOSIT_RATE_PCT)} su ${formatEuro(p.cash)}`,
      icon: 'savings',
      shape: 'gem',
      on: false,
    });
  }
  return out;
}

/** Number of points drawn on the projection chart. */
export const CHART_POINTS = 8;

export interface SimResult {
  readonly gross: number;
  readonly net: number;
  readonly loss: number;
  /** Part of the loss due to subscriptions (after the "cut" scenario), or null when not included. */
  readonly subscriptionsLoss: number | null;
  /** Gain of every scenario with the current inputs (0 when its cost is not included). */
  readonly scenarioGains: Readonly<Record<string, number>>;
  readonly grossSeries: number[];
  readonly netSeries: number[];
  readonly axisLabels: string[];
}

/** Future value of `monthly` € paid at the start of every month for `months` months at `ratePct` a year. */
export function futureValueOfMonthly(monthly: number, ratePct: number, months: number): number {
  const r = ratePct / 100 / 12;
  let v = 0;
  for (let m = 0; m < months; m++) v = (v + monthly) * (1 + r);
  return v;
}

/** Effective costs once included costs and active scenarios are applied. */
interface Effective {
  readonly pctCosts: number;
  readonly fixedMonthly: number;
  readonly tax: boolean;
  readonly depositCash: number;
}

function effective(p: CostParams, included: ReadonlySet<string>, active: ReadonlySet<string>): Effective {
  let ter = included.has('ter') ? p.terPct : 0;
  if (included.has('ter') && active.has('cheaper-etf') && p.topFund && p.portfolioValue > 0) {
    const saved = (p.topFund.value * Math.max(0, p.topFund.terPct - CHEAP_TER_PCT)) / p.portfolioValue;
    ter = Math.max(0, ter - saved);
  }
  const broker = included.has('broker') && !active.has('zero-pac') ? p.brokerMonthly : 0;
  const subs = included.has('subs') && !active.has('cut-subs') ? p.subsMonthly : 0;
  return {
    pctCosts: ter + (included.has('bollo') ? p.stampPct : 0),
    fixedMonthly: broker + subs,
    tax: included.has('tax'),
    depositCash: active.has('deposit') ? p.cash : 0,
  };
}

/** Value after `months`, as if redeemed then (tax on the gain), in nominal euros. */
function project(inputs: SimInputs, months: number, e: Effective | null): number {
  const rate = inputs.rate - (e?.pctCosts ?? 0);
  const r = rate / 100 / 12;
  const contribution = Math.max(0, inputs.monthly - (e?.fixedMonthly ?? 0));
  let v = inputs.initial;
  for (let m = 0; m < months; m++) v = (v + contribution) * (1 + r);
  if (!e) return v;
  if (e.depositCash > 0) v += e.depositCash * (Math.pow(1 + DEPOSIT_RATE_PCT / 100 / 12, months) - 1);
  if (e.tax) {
    const paidIn = inputs.initial + contribution * months;
    v -= (Math.max(0, v - paidIn) * GAINS_TAX_PCT) / 100;
  }
  return v;
}

/** Divides a value `months` from now by the inflation in between (today's euros). */
function deflator(months: number, real: boolean): number {
  return real ? Math.pow(1 + INFLATION_PCT / 100, months / 12) : 1;
}

const round = (v: number, step: number) => Math.round(v / step) * step;

export function simulate(
  inputs: SimInputs,
  params: CostParams,
  scenarios: readonly Scenario[],
  included: ReadonlySet<string>,
  active: ReadonlySet<string>,
  /** Show every value in today's euros (inflation is not counted as a cost). */
  real = false,
): SimResult {
  const months = Math.round(inputs.years * 12);
  const d = deflator(months, real);
  const grossRaw = project(inputs, months, null) / d;
  const netAt = (act: ReadonlySet<string>, inc: ReadonlySet<string> = included) =>
    project(inputs, months, effective(params, inc, act)) / d;
  const netRaw = netAt(active);

  // Each scenario on its own, against the costs included and no other scenario.
  const none = new Set<string>();
  const base = netAt(none);
  const scenarioGains: Record<string, number> = {};
  for (const s of scenarios) {
    const available = !s.requires || included.has(s.requires);
    scenarioGains[s.id] = available ? Math.max(0, round(netAt(new Set([s.id])) - base, 50)) : 0;
  }

  const gross = round(grossRaw, 100);
  const net = Math.min(gross, round(netRaw, 100));
  const loss = gross - net;

  let subscriptionsLoss: number | null = null;
  if (included.has('subs')) {
    const withoutSubs = new Set(included);
    withoutSubs.delete('subs');
    subscriptionsLoss = Math.max(0, round(netAt(active, withoutSubs) - netRaw, 100));
  }

  const grossSeries: number[] = [];
  const netSeries: number[] = [];
  const e = effective(params, included, active);
  for (let i = 0; i < CHART_POINTS; i++) {
    const m = Math.round((months * i) / (CHART_POINTS - 1));
    grossSeries.push(project(inputs, m, null) / deflator(m, real));
    netSeries.push(project(inputs, m, e) / deflator(m, real));
  }

  const axisLabels = [0, 0.25, 0.5, 0.75, 1].map((t, i) => {
    if (i === 0) return 'oggi';
    const y = inputs.years * t;
    return `${Number.isInteger(y) ? y : y.toFixed(1).replace('.', ',')} a`;
  });

  return { gross, net, loss, subscriptionsLoss, scenarioGains, grossSeries, netSeries, axisLabels };
}
