import { formatPercent } from '../../../shared/format';
import { CardTone } from '../../../shared/ui/card/card';
import { Goal, GoalTone } from './goal.model';

/** Strong colour of each goal tone (icon shape, percentage, progress). */
export const GOAL_TONE_COLOR: Record<GoalTone, string> = {
  success: 'var(--mu-success)',
  primary: 'var(--mu-primary)',
  warning: 'var(--mu-warning)',
  secondary: 'var(--mu-secondary)',
};

/** Card background per goal tone: 60% containers, neutral surface for long-term goals (6.1). */
export function goalCardTone(tone: GoalTone): { tone: CardTone; soft: boolean } {
  return tone === 'secondary' ? { tone: 'surface', soft: false } : { tone, soft: true };
}

export function goalProgress(goal: Goal): number {
  return goal.target > 0 ? Math.min(100, (goal.saved / goal.target) * 100) : 0;
}

/** "62%", "41%", "0,2%" — one decimal only below 1%. */
export function formatGoalPct(goal: Goal): string {
  const p = goalProgress(goal);
  return formatPercent(p, { decimals: p > 0 && p < 1 ? 1 : 0 });
}
