import { DestroyRef, ElementRef, Signal, afterNextRender, inject, signal } from '@angular/core';
import { prefersReducedMotion } from './host-width';

/**
 * Signal that turns `true` when the chart should play its entrance animation:
 * immediately if the host is on screen at first render, otherwise when it is about to
 * scroll into view. Charts bind it to the `mu-enter` host class; the motion mixin only
 * animates under that class.
 *
 * Off-screen charts therefore render directly in their final state — which also keeps
 * full-page screenshots faithful (Chrome does not tick compositor animations of
 * elements outside the viewport). Never fires with reduced motion.
 */
export function injectChartEntrance(): Signal<boolean> {
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const destroyRef = inject(DestroyRef);
  const enter = signal(false);

  afterNextRender(() => {
    if (prefersReducedMotion()) return;
    const r = host.getBoundingClientRect();
    if (r.bottom > 0 && r.top < innerHeight) {
      enter.set(true);
      return;
    }
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          enter.set(true);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px 120px 0px' },
    );
    io.observe(host);
    destroyRef.onDestroy(() => io.disconnect());
  });

  return enter.asReadonly();
}
