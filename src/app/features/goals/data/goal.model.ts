import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { YearMonth } from './goal-plan';
import { FundingDto, GoalDto } from './goals.dto';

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

/** View model of a goal (6.1 card, 6.3 detail), derived from the API's {@link GoalDto}. */
export interface Goal {
  /** Goal UUID (routes use it: `/goals/<id>`). */
  id: string;
  accountId: string;
  name: string;
  /** Subtitle under the name ("Cointestato · entro agosto 2027"). */
  description: string;
  icon: string;
  shape: ShapeName;
  tone: GoalTone;
  saved: number;
  target: number;
  monthly: number;
  /** Deadline as shown ("ago 2027", "2051" for long-term goals). */
  deadline: string;
  /** Deadline month, `null` when the goal has none. */
  deadlineMonth: YearMonth | null;
  /** Under the deadline in 6.3 ("8 mesi"). */
  deadlineNote: string;
  /** Status tag in 6.1 ("In linea · ago 2027"). */
  status: string;
  /** Reached or on track (drives "In linea 3 su 4"). */
  onTrack: boolean;
  /** Funding source labels ("Risparmio Revolut"). */
  sources: string[];
  /** Funding sources as the API returns them (plan item links and monthly amounts). */
  fundingSources: FundingDto[];
  /** Footer line of the 6.1 card ("Finanziato da Risparmio Revolut · 180 €/mese"). */
  funding: string;
  /** Account the goal belongs to (6.3 chip "Cointestato"). */
  account: string;
  scenarios: GoalScenario[];
  advice: GoalAdvice;
  /** The API row the view model was built from. */
  dto: GoalDto;
}
