import { ChangeDetectionStrategy, Component, ElementRef, inject, input, model } from '@angular/core';

/** Day shown in the strip. */
export interface DayStripItem {
  offset: number;
  dow: string;
  dowLong: string;
  date: number;
  /** Number of events that day (dots, max 3). */
  count: number;
}

/**
 * 7.10 week strip: seven equal pills (weekday, date, one dot per event). Single choice with
 * radiogroup semantics, roving tabindex and ←/→/Home/End.
 */
@Component({
  selector: 'mu-agent-b-day-strip',
  template: `
    @for (d of days(); track d.offset; let i = $index) {
      <button
        type="button"
        class="day"
        role="radio"
        [class.selected]="d.offset === value()"
        [attr.aria-checked]="d.offset === value()"
        [attr.aria-label]="d.dowLong + ' ' + d.date + ', ' + countLabel(d.count)"
        [attr.tabindex]="d.offset === value() ? 0 : -1"
        (click)="value.set(d.offset)"
      >
        <span class="dow">{{ d.dow }}</span>
        <span class="date">{{ d.date }}</span>
        <span class="dots" aria-hidden="true">
          @for (_ of dots(d.count); track $index) {
            <span class="dot"></span>
          }
        </span>
      </button>
    }
  `,
  styles: `
    :host {
      display: flex;
      gap: 6px;
    }
    .day {
      position: relative;
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      padding: 10px 0;
      border: 0;
      border-radius: 24px;
      background: var(--mu-surface-container-low);
      color: var(--mu-on-surface);
      font: inherit;
      cursor: pointer;
      overflow: hidden;
      transition:
        background-color var(--mu-dur-short) linear,
        border-radius var(--mu-dur-medium) var(--mu-ease-spring);
      -webkit-tap-highlight-color: transparent;
    }
    .day::before {
      content: '';
      position: absolute;
      inset: 0;
      background: currentColor;
      opacity: 0;
      transition: opacity var(--mu-dur-short) linear;
    }
    .day:hover::before {
      opacity: 0.08;
    }
    .day:active {
      border-radius: 16px;
    }
    .day:active::before {
      opacity: 0.1;
    }
    .day:focus-visible {
      outline: 3px solid var(--mu-primary);
      outline-offset: 2px;
    }
    .dow {
      font-size: 11px;
      line-height: normal;
      font-weight: 600;
      letter-spacing: 0.4px;
      color: var(--mu-on-surface-variant);
    }
    .date {
      font-size: 16px;
      line-height: normal;
      font-weight: 700;
      letter-spacing: 0.1px;
    }
    .dots {
      display: flex;
      gap: 3px;
      height: 6px;
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 3px;
      background: var(--mu-primary);
    }
    .selected {
      background: var(--mu-primary);
      color: var(--mu-on-primary);
      .dow {
        color: var(--mu-on-primary);
      }
      .dot {
        background: var(--mu-on-primary);
      }
    }
  `,
  host: {
    role: 'radiogroup',
    '[attr.aria-label]': 'label()',
    '(keydown)': 'onKeydown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentBDayStrip {
  /** Days to show, in order. */
  readonly days = input.required<readonly DayStripItem[]>();
  /** Selected day offset (two-way bindable). */
  readonly value = model(0);
  /** Accessible name of the group. */
  readonly label = input('Giorno');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected dots(count: number): number[] {
    return Array.from({ length: Math.min(count, 3) }, (_, i) => i);
  }

  protected countLabel(count: number): string {
    return count === 0 ? 'nessuna esecuzione' : count === 1 ? '1 esecuzione' : `${count} esecuzioni`;
  }

  protected onKeydown(event: KeyboardEvent): void {
    const days = this.days();
    const i = days.findIndex((d) => d.offset === this.value());
    let next = i;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = Math.min(days.length - 1, i + 1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = Math.max(0, i - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = days.length - 1;
    else return;
    event.preventDefault();
    this.value.set(days[next].offset);
    this.host.nativeElement.querySelectorAll<HTMLButtonElement>('.day')[next]?.focus();
  }
}
