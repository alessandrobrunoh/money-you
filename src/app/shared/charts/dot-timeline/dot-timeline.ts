import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { injectChartEntrance } from '../core/entrance';
import { ProgressRing } from '../progress-ring/progress-ring';

/** State of one period. */
export type TimelineState = 'done' | 'missed' | 'current' | 'todo';

/** One period (month, week…) of the timeline. */
export interface TimelineItem {
  /** Short label under the marker, e.g. `G`, `F`, `M`. */
  label: string;
  state: TimelineState;
  /** Progress 0–100 of the `current` period (drawn as a mini ring). */
  progress?: number;
  /** Accessible name of the period, e.g. "gennaio". Default: `label`. */
  name?: string;
}

const STATE_TEXT: Record<TimelineState, string> = {
  done: 'completato',
  missed: 'mancato',
  current: 'in corso',
  todo: 'da fare',
};

/** 7-sided rounded "cookie" shape from the mockup (22×22 viewBox). */
const COOKIE =
  'M9.713 0.468C10.544 0.166 11.456 0.166 12.287 0.468L16.784 2.105C17.615 2.408 18.313 2.993 18.755 3.759L21.148 7.904' +
  'C21.59 8.67 21.749 9.567 21.595 10.438L20.764 15.151C20.61 16.023 20.155 16.812 19.477 17.38L15.811 20.456' +
  'C15.134 21.025 14.277 21.337 13.393 21.337L8.607 21.337C7.723 21.337 6.866 21.025 6.189 20.456L2.523 17.38' +
  'C1.845 16.812 1.39 16.023 1.236 15.151L0.405 10.438C0.251 9.567 0.41 8.67 0.852 7.904L3.245 3.759' +
  'C3.687 2.993 4.385 2.408 5.216 2.105L9.713 0.468Z';

/**
 * Row of period markers with labels (4.4 "Ultimi 12 mesi": done = filled cookie,
 * missed = pale red circle, current = mini progress ring). Spreads edge to edge.
 *
 * @example
 * <mu-dot-timeline [items]="[
 *   { label: 'G', state: 'done' }, { label: 'F', state: 'done' }, { label: 'M', state: 'missed' }, …,
 *   { label: 'D', state: 'current', progress: 75 },
 * ]" />
 */
@Component({
  selector: 'mu-dot-timeline',
  imports: [ProgressRing],
  templateUrl: './dot-timeline.html',
  styleUrl: './dot-timeline.scss',
  host: {
    role: 'list',
    '[attr.aria-label]': 'ariaLabel() ?? null',
    '[class.mu-enter]': 'enter()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DotTimeline {
  protected readonly enter = injectChartEntrance();

  /** Periods, oldest first. */
  readonly items = input.required<readonly TimelineItem[]>();
  /** Marker size in px. */
  readonly size = input(22);
  /** Colour of completed periods. */
  readonly doneColor = input('var(--mu-primary)');
  /** Colour of missed periods. */
  readonly missedColor = input('var(--mu-error-container)');
  /** Colour of future periods. */
  readonly todoColor = input('var(--mu-surface-container-highest)');
  /** Accessible name of the list, e.g. "Ultimi 12 mesi". */
  readonly ariaLabel = input<string | undefined>(undefined);

  protected readonly cookie = COOKIE;

  protected readonly drawn = computed(() =>
    this.items().map((i) => ({
      ...i,
      a11y: `${i.name ?? i.label}: ${STATE_TEXT[i.state]}${i.state === 'current' && i.progress !== undefined ? ` ${Math.round(i.progress)}%` : ''}`,
    })),
  );
}
