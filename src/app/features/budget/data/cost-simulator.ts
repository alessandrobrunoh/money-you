import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/**
 * 5.6 Simulatore costi — mock projection model.
 *
 * The gross line is a real monthly compounding projection (contributions at the start of each
 * month). Every cost and every "what if" scenario carries the effect it has in the mockup's default
 * case (€ at 20 years) and scales with the inputs through a factor that matches its nature:
 * percentage costs follow the final balance, fixed monthly costs follow the annuity factor, the
 * capital gains tax follows the gains. Defaults therefore reproduce the mockup figures exactly,
 * while any change (inputs, checkboxes, switches) recomputes the projection live.
 */

export interface SimInputs {
  readonly initial: number;
  readonly monthly: number;
  /** Gross annual return (%). */
  readonly rate: number;
  readonly years: number;
}

export const SIM_DEFAULTS: SimInputs = { initial: 12480, monthly: 1000, rate: 6, years: 20 };

/** How an effect scales when the inputs change. */
export type EffectScale = 'balance' | 'annuity' | 'gain' | 'deposit';

export interface IncludedCost {
  readonly id: string;
  readonly label: string;
  readonly valueLabel: string;
  /** Loss at the horizon in the default case, €. */
  readonly loss: number;
  readonly scale: EffectScale;
}

export const INCLUDED_COSTS: readonly IncludedCost[] = [
  { id: 'ter', label: 'TER ETF', valueLabel: '0,19% / anno', loss: 11000, scale: 'balance' },
  { id: 'broker', label: 'Commissioni broker', valueLabel: '€ 5,70 / mese', loss: 2650, scale: 'annuity' },
  { id: 'subs', label: 'Abbonamenti', valueLabel: '€ 24,93 / mese', loss: 28700, scale: 'annuity' },
  { id: 'bollo', label: 'Bollo', valueLabel: '0,20% / anno', loss: 11600, scale: 'balance' },
  { id: 'tax', label: 'Tasse sul guadagno', valueLabel: '26% al riscatto', loss: 26250, scale: 'gain' },
  { id: 'inflation', label: 'Inflazione', valueLabel: '2,0% · valori reali', loss: 6000, scale: 'balance' },
];

export interface Scenario {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly icon: string;
  readonly shape: ShapeName;
  /** Gain at the horizon in the default case, €. */
  readonly gain: number;
  readonly scale: EffectScale;
  /** Active by default. */
  readonly on: boolean;
  /** The scenario saves on this cost: no gain when the cost is not included. */
  readonly requires?: string;
}

export const SCENARIOS: readonly Scenario[] = [
  { id: 'spyi', label: 'Passa a VWCE → SPYI', detail: 'TER da 0,22% a 0,17%', icon: 'swap_horiz', shape: 'cookie', gain: 4100, scale: 'balance', on: true, requires: 'ter' },
  { id: 'cut-subs', label: 'Disdici TradingView e Il Sole', detail: '−€ 17,94 al mese', icon: 'content_cut', shape: 'square', gain: 7400, scale: 'annuity', on: true, requires: 'subs' },
  { id: 'zero-pac', label: 'Broker PAC a zero commissioni', detail: '−€ 5,70 al mese', icon: 'shopping_cart', shape: 'circle', gain: 2350, scale: 'annuity', on: false, requires: 'broker' },
  { id: 'deposit', label: 'Conto deposito al posto del CC', detail: '+2,5% su € 1.200', icon: 'savings', shape: 'gem', gain: 1050, scale: 'deposit', on: false },
];

/** Value without costs in the default case (mockup "Senza costi"). */
const GROSS_AT_DEFAULTS = 505_900;
/** Number of points drawn on the projection chart. */
export const CHART_POINTS = 8;

/** Balance after `months` of compounding, contributions at the start of each month. */
function grossAt(inputs: SimInputs, months: number): number {
  const r = inputs.rate / 100 / 12;
  let v = inputs.initial;
  for (let m = 0; m < months; m++) v = (v + inputs.monthly) * (1 + r);
  return v;
}

/** Future value of 1 € paid at the start of every month for `months` months. */
function annuityFactor(rate: number, months: number): number {
  const r = rate / 100 / 12;
  let f = 0;
  for (let m = 0; m < months; m++) f = (f + 1) * (1 + r);
  return f;
}

const invested = (i: SimInputs) => i.initial + i.monthly * 12 * i.years;
const DEFAULT_GROSS = grossAt(SIM_DEFAULTS, SIM_DEFAULTS.years * 12);
const DEFAULT_ANNUITY = annuityFactor(SIM_DEFAULTS.rate, SIM_DEFAULTS.years * 12);
const DEFAULT_GAIN = DEFAULT_GROSS - invested(SIM_DEFAULTS);
/** Calibration so the model's default gross equals the mockup figure. */
const CALIBRATION = GROSS_AT_DEFAULTS / DEFAULT_GROSS;

export interface SimResult {
  readonly gross: number;
  readonly net: number;
  readonly loss: number;
  /** Net loss due to subscriptions (after the "cut" scenario), or null when not included. */
  readonly subscriptionsLoss: number | null;
  /** Gain of every scenario with the current inputs (0 when its cost is not included). */
  readonly scenarioGains: Readonly<Record<string, number>>;
  readonly grossSeries: number[];
  readonly netSeries: number[];
  readonly axisLabels: string[];
}

const round = (v: number, step: number) => Math.round(v / step) * step;

export function simulate(inputs: SimInputs, included: ReadonlySet<string>, active: ReadonlySet<string>): SimResult {
  const months = Math.round(inputs.years * 12);
  const grossRaw = grossAt(inputs, months);
  const factors: Record<EffectScale, number> = {
    balance: grossRaw / DEFAULT_GROSS,
    annuity: annuityFactor(inputs.rate, months) / DEFAULT_ANNUITY,
    gain: Math.max(0, grossRaw - invested(inputs)) / DEFAULT_GAIN,
    deposit: (Math.pow(1.025, inputs.years) - 1) / (Math.pow(1.025, SIM_DEFAULTS.years) - 1),
  };

  const costLoss = (c: IncludedCost) => (included.has(c.id) ? c.loss * factors[c.scale] : 0);
  const scenarioGains: Record<string, number> = {};
  for (const s of SCENARIOS) {
    const available = !s.requires || included.has(s.requires);
    scenarioGains[s.id] = available ? round(s.gain * factors[s.scale], 50) : 0;
  }
  const activeGain = SCENARIOS.reduce((sum, s) => sum + (active.has(s.id) ? scenarioGains[s.id] : 0), 0);

  const gross = round(grossRaw * CALIBRATION, 100);
  const totalCostLoss = INCLUDED_COSTS.reduce((sum, c) => sum + costLoss(c), 0);
  const loss = Math.max(0, round(totalCostLoss - activeGain, 100));
  const net = gross - loss;

  const subs = INCLUDED_COSTS.find((c) => c.id === 'subs')!;
  const subscriptionsLoss = included.has('subs')
    ? Math.max(0, round(costLoss(subs) - (active.has('cut-subs') ? scenarioGains['cut-subs'] : 0), 100))
    : null;

  // Chart: gross balance at evenly spaced points; costs grow with gains and time.
  const g0 = inputs.initial;
  const grossSeries: number[] = [];
  const netSeries: number[] = [];
  for (let i = 0; i < CHART_POINTS; i++) {
    const t = i / (CHART_POINTS - 1);
    const g = grossAt(inputs, Math.round(months * t)) * CALIBRATION;
    const progress = grossRaw > g0 ? ((g / CALIBRATION - g0) / (grossRaw - g0)) * t : t;
    grossSeries.push(g);
    netSeries.push(g - loss * progress);
  }

  const axisLabels = [0, 0.25, 0.5, 0.75, 1].map((t, i) => {
    if (i === 0) return 'oggi';
    const y = inputs.years * t;
    return `${Number.isInteger(y) ? y : y.toFixed(1).replace('.', ',')} a`;
  });

  return { gross, net, loss, subscriptionsLoss, scenarioGains, grossSeries, netSeries, axisLabels };
}

/** Parses Italian-formatted numbers typed by the user ("12.480", "6,5% / anno", "€ 1.000"). */
export function parseItNumber(text: string): number | null {
  const cleaned = text.replace(/[^\d.,-]/g, '');
  if (!cleaned) return null;
  let normalized: string;
  if (cleaned.includes(',')) normalized = cleaned.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) normalized = cleaned.replace(/\./g, '');
  else normalized = cleaned;
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : null;
}
