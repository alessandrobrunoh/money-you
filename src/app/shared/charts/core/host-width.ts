import { DestroyRef, ElementRef, Signal, afterNextRender, inject, signal } from '@angular/core';

/**
 * Signal with the live content width (px) of the current component's host element.
 * Used by charts whose geometry must be computed in real pixels (e.g. waves whose
 * wavelength is fixed in px). Must be called in an injection context (field initialiser).
 *
 * Returns `fallback` until the first render has been measured.
 */
export function injectHostWidth(fallback = 0): Signal<number> {
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const destroyRef = inject(DestroyRef);
  const width = signal(fallback);

  afterNextRender(() => {
    width.set(host.getBoundingClientRect().width || fallback);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) width.set(w);
    });
    observer.observe(host);
    destroyRef.onDestroy(() => observer.disconnect());
  });

  return width.asReadonly();
}

/** True when the user asked the OS to minimise motion. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
