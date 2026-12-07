import { DOCUMENT, Injectable, inject, signal } from '@angular/core';

/** Scroll distance (px) that counts as a deliberate move, so tiny jitters don't toggle anything. */
const THRESHOLD = 8;
/** Near the top or the bottom of the page the FAB is always shown in full. */
const EDGE = 56;

/**
 * Whether the person is scrolling down through the page. Floating FABs use it to collapse (extended) or hide
 * (icon-only) while the content moves under them, and come back on the first scroll up, near the top, and at the
 * end of the page, where `mu-page` reserves room for them.
 */
@Injectable({ providedIn: 'root' })
export class ScrollDirection {
  /** True while scrolling down, away from the top and the bottom of the page. */
  readonly down = signal(false);

  constructor() {
    const doc = inject(DOCUMENT);
    const view = doc.defaultView;
    if (!view) return;
    let last = view.scrollY;
    view.addEventListener(
      'scroll',
      () => {
        const y = view.scrollY;
        const dy = y - last;
        const atEnd = view.innerHeight + y >= doc.documentElement.scrollHeight - EDGE;
        if (y < EDGE || atEnd) this.down.set(false);
        else if (dy > THRESHOLD) this.down.set(true);
        else if (dy < -THRESHOLD) this.down.set(false);
        else return; // keep `last` until the move is big enough
        last = y;
      },
      { passive: true },
    );
  }
}
