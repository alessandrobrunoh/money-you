import { Injectable, computed, signal } from '@angular/core';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { Goal } from './goal.model';
import { YearMonth, addMonths, longMonth, monthsUntil, shortMonth } from './goal-plan';
import { GOALS } from './goals.mock';

/** What 6.2 "Nuovo obiettivo" collects. */
export interface GoalDraft {
  name: string;
  icon: string;
  shape: ShapeName;
  target: number;
  deadline: YearMonth;
  sources: string[];
  monthly: number;
  /** Arrival month computed by the form, `null` if it never gets there. */
  arrival: YearMonth | null;
  onTime: boolean;
}

/** Mock goals of the family (6.1 list, 6.3 detail); 6.2 adds to it. */
@Injectable({ providedIn: 'root' })
export class GoalsStore {
  readonly goals = signal<Goal[]>(GOALS);

  /** 6.1 header tiles. */
  readonly totalSaved = computed(() => this.goals().reduce((sum, g) => sum + g.saved, 0));
  readonly totalMonthly = computed(() => this.goals().reduce((sum, g) => sum + g.monthly, 0));
  readonly onTrackCount = computed(() => this.goals().filter((g) => g.onTrack).length);

  byId(id: string | null | undefined): Goal | undefined {
    return this.goals().find((g) => g.id === id);
  }

  /** Adds a goal created in 6.2 and returns its id. */
  add(draft: GoalDraft): string {
    const name = draft.name.trim() || 'Nuovo obiettivo';
    const id = this.uniqueId(slugify(name));
    const sources = draft.sources.length ? draft.sources : ['Risparmio Revolut'];
    const months = monthsUntil(draft.deadline);
    const steps = 8;
    const reach = draft.monthly > 0 ? draft.target / draft.monthly : months * 2;
    const horizon = Math.max(months, Math.ceil(reach), 1);
    const at = (i: number, skip = 0) =>
      Math.round(Math.min(draft.target, Math.max(0, (horizon * i) / (steps - 1) - skip) * draft.monthly));

    const goal: Goal = {
      id,
      name,
      description: `Entro ${longMonth(draft.deadline)}`,
      icon: draft.icon,
      shape: draft.shape,
      tone: draft.onTime ? 'primary' : 'warning',
      saved: 0,
      target: draft.target,
      monthly: draft.monthly,
      deadline: shortMonth(draft.deadline),
      deadlineNote: months === 1 ? '1 mese' : `${months} mesi`,
      status: draft.onTime ? `Nuovo · ${shortMonth(draft.deadline)}` : 'Da rivedere',
      onTrack: draft.onTime,
      sources,
      funding: `Finanziato da ${sources.join(' · ')} · ${draft.monthly} €/mese`,
      account: 'Personale',
      scenarios: [
        {
          label: `Base · ${draft.monthly} €/mese`,
          reachedBy: draft.arrival ? shortMonth(draft.arrival) : 'mai',
          tone: draft.onTime ? 'success' : 'error',
          color: 'var(--mu-primary)',
          values: Array.from({ length: steps }, (_, i) => at(i)),
        },
        {
          label: 'Se salti 3 versamenti',
          reachedBy: draft.arrival ? shortMonth(addMonths(draft.arrival, 3)) : 'mai',
          tone: 'warning',
          color: 'var(--mu-tertiary)',
          dashed: true,
          values: Array.from({ length: steps }, (_, i) => at(i, 3)),
        },
      ],
      advice: {
        tone: 'secondary',
        icon: 'info',
        title: 'Obiettivo appena creato',
        text: 'Il primo accantonamento parte con il prossimo versamento del piano. L’agente ti avvisa se resti indietro.',
      },
    };
    this.goals.update((list) => [...list, goal]);
    return id;
  }

  /** 6.3 "Aggiungi soldi": one-off deposit into a goal. */
  addMoney(id: string, amount: number): void {
    this.goals.update((list) =>
      list.map((g) => {
        if (g.id !== id || amount <= 0) return g;
        const saved = g.saved + amount;
        return saved >= g.target
          ? { ...g, saved, tone: 'success', status: 'Raggiunto', onTrack: true }
          : { ...g, saved };
      }),
    );
  }

  remove(id: string): void {
    this.goals.update((list) => list.filter((g) => g.id !== id));
  }

  private uniqueId(base: string): string {
    let id = base || 'obiettivo';
    for (let n = 2; this.byId(id) || id === 'new'; n++) id = `${base}-${n}`;
    return id;
  }
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
