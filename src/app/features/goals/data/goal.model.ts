import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** Colour family of a goal card (6.1): reached, on track, late, long term. */
export type GoalTone = 'success' | 'primary' | 'warning' | 'secondary';

/** One projected scenario in 6.3 "Proiezione". */
export interface GoalScenario {
  label: string;
  /** Month the scenario reaches the target, e.g. "lug 2027". */
  reachedBy: string;
  /** Text tone of `reachedBy`. */
  tone: 'success' | 'warning' | 'error';
  /** CSS colour of the line and legend dot. */
  color: string;
  /** Cumulative balance, one value per chart step (shared x positions); `null` = no point. */
  values: (number | null)[];
  dashed?: boolean;
}

/** Callout shown under the projection (6.3 "Orizzonte breve…"). */
export interface GoalAdvice {
  tone: 'warning' | 'success' | 'primary' | 'secondary';
  icon: string;
  title: string;
  text: string;
}

export interface Goal {
  id: string;
  name: string;
  /** Subtitle under the name ("Viaggio di 3 settimane"). */
  description: string;
  icon: string;
  shape: ShapeName;
  tone: GoalTone;
  saved: number;
  target: number;
  monthly: number;
  /** Deadline as shown ("ago 2027"). */
  deadline: string;
  /** Under the deadline in 6.3 ("20 mesi"). */
  deadlineNote: string;
  /** Status tag in 6.1 ("In linea · ago 2027"). */
  status: string;
  /** `false` only for goals behind schedule (drives "In linea 3 su 4"). */
  onTrack: boolean;
  /** Funding sources ("Risparmio Revolut"). */
  sources: string[];
  /** Footer line of the 6.1 card ("Finanziato da Trading · 40 €/mese"). */
  funding: string;
  /** Account the goal belongs to (6.3 chip "Cointestato"). */
  account: string;
  scenarios: GoalScenario[];
  advice: GoalAdvice;
}
