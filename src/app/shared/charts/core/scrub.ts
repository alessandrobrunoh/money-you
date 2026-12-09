import { DestroyRef, Signal, inject, signal } from '@angular/core';
import { clamp } from './geometry';

/** How long the tooltip stays after a finger lifts, ms. */
const TOUCH_LINGER = 1600;

/**
 * Tooltip "scrubbing" shared by the line and bar charts: the index under the pointer (hover, or a finger dragging
 * sideways: vertical swipes still scroll the page) and arrow-key navigation when the chart has focus.
 *
 * The component maps a pointer x (px from the plot's left edge) to an index with `indexAt`; `active` is the index
 * shown, `null` when the tooltip is hidden. `keyboard` is true when the last move came from the keyboard, so the chart
 * can announce the value to screen readers without chattering during pointer moves.
 */
export class ChartScrub {
  readonly active = signal<number | null>(null);
  readonly keyboard = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly count: Signal<number>,
    private readonly indexAt: (x: number) => number,
  ) {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  private show(i: number, keyboard: boolean): void {
    clearTimeout(this.timer);
    const n = this.count();
    if (n <= 0) return;
    this.keyboard.set(keyboard);
    this.active.set(clamp(Math.round(i), 0, n - 1));
  }

  hide(): void {
    clearTimeout(this.timer);
    this.active.set(null);
  }

  private fromEvent(e: PointerEvent): void {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.show(this.indexAt(e.clientX - rect.left), false);
  }

  onPointerDown(e: PointerEvent): void {
    this.fromEvent(e);
  }

  onPointerMove(e: PointerEvent): void {
    // A mouse hovers; a finger or pen only scrubs while touching.
    if (e.pointerType === 'mouse' || e.buttons > 0 || e.pressure > 0) this.fromEvent(e);
  }

  /** Mouse out: hide now. Finger lifted: leave the value readable for a moment. */
  onPointerEnd(e: PointerEvent): void {
    if (e.pointerType === 'mouse') {
      this.hide();
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.active.set(null), TOUCH_LINGER);
  }

  /** ←/→ move one point, Home/End jump to the ends, Esc hides. */
  onKeydown(e: KeyboardEvent): void {
    const n = this.count();
    if (!n) return;
    const cur = this.active();
    let next: number | null = null;
    switch (e.key) {
      case 'ArrowRight':
        next = cur === null ? n - 1 : cur + 1;
        break;
      case 'ArrowLeft':
        next = cur === null ? n - 1 : cur - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = n - 1;
        break;
      case 'Escape':
        if (cur === null) return;
        this.hide();
        e.preventDefault();
        return;
      default:
        return;
    }
    e.preventDefault();
    this.show(next, true);
  }
}

/** One line of a chart tooltip. */
export interface TooltipRow {
  color: string;
  label: string;
  value: string;
  /** Dashed marker (e.g. "Versato"). */
  dashed?: boolean;
}

/** Tooltip content and where it hangs (x in px from the plot's left edge). */
export interface TooltipView {
  x: number;
  title: string;
  rows: TooltipRow[];
  /** Horizontal alignment so the bubble stays inside the chart. */
  align: 'start' | 'center' | 'end';
}

/** Keeps the bubble inside the chart: left third → grows right, right third → grows left. */
export function tooltipAlign(x: number, width: number): TooltipView['align'] {
  if (x < width * 0.3) return 'start';
  if (x > width * 0.7) return 'end';
  return 'center';
}

/** Plain-text version of a tooltip, for the live region ("3 dic: Valore € 12.480, Versato € 11.000"). */
export function tooltipText(t: TooltipView): string {
  const rows = t.rows.map((r) => (r.label ? `${r.label} ${r.value}` : r.value)).join(', ');
  return t.title ? `${t.title}: ${rows}` : rows;
}

/**
 * "Nice" axis ticks covering `[lo, hi]` with about `count` steps of 1, 2, 2.5 or 5 × 10ⁿ. Returns the ticks (bottom
 * first); the chart stretches its value axis to the first and last tick so grid lines land on round numbers.
 */
export function niceTicks(lo: number, hi: number, count: number): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || count < 2) return [];
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.05 || 1;
    lo -= pad;
    hi += pad;
  }
  const raw = (hi - lo) / (count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return ticks;
}
