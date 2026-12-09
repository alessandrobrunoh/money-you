import { DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import {
  NavigationBehaviorOptions,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
} from '@angular/router';

/** History-state key holding how many in-app entries sit below the current one. */
const DEPTH_KEY = 'muDepth';

/** Start destination: back from a tab root lands here, back from here leaves the app. */
export const START_URL = '/home';

/**
 * Records the app's own navigations so "back" never pushes a new entry.
 *
 * Every history entry the router writes gets a `muDepth` in its state: the number of in-app entries below it
 * (0 = the first screen of this visit, a deep link or a fresh tab). Back/forward restore the stored depth, a reload
 * reads it back, a push adds one and a replace keeps it. With that:
 *
 * - `back(fallback)` steps back in history when there is an in-app entry to return to, otherwise replaces the
 *   current entry with `fallback` (the parent screen). It never pushes, so ← and the browser / Android back can't
 *   bounce between a child and its parent.
 * - `finish(url)` leaves a form or flow once it is done: back to `url` if it is an entry below, else replace. Use it
 *   for every "saved / created / deleted / signed" redirect so the form never stays in history.
 * - `selectTab(url)` gives the navigation bar / rail the Android behaviour: from Home a tab is pushed (back returns to
 *   Home); from any other screen with the bar it replaces the current entry (tabs don't stack up); Home goes back to
 *   the Home entry below when there is one. So back from a tab root goes to Home, and back from Home leaves.
 *
 * Sheet entries (`SheetHistory`) copy the state of the page under them, so they share its depth.
 */
@Injectable({ providedIn: 'root' })
export class NavigationHistory {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly history = inject(DOCUMENT).defaultView?.history;

  /** Depth stored in the entry the app was loaded on (a reload keeps it; a new tab has none). */
  private readonly loadDepth = depthOf(this.history?.state);
  private readonly depth = signal(0);
  /** URL of the in-app entry at each depth, as far as this visit has seen them (a reload forgets the ones below). */
  private stack: (string | undefined)[] = [];
  private url: string | null = null;
  private trigger: NavigationStart['navigationTrigger'] = 'imperative';
  private restoredDepth = 0;
  /** Depth a multi-step back (`backTo`) is heading for, until it gets there. */
  private target: number | null = null;

  /** True when the current screen has an in-app entry below it to go back to. */
  readonly canGoBack = computed(() => this.depth() > 0);

  constructor() {
    inject(DOCUMENT).defaultView?.addEventListener('popstate', (e) => this.onPop(e.state));
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationStart) {
        this.trigger = e.navigationTrigger;
        this.restoredDepth = depthOf(e.restoredState);
      } else if (e instanceof NavigationEnd) {
        this.onEnd(e.urlAfterRedirects);
      } else if (e instanceof NavigationCancel || e instanceof NavigationError) {
        // The router may rewrite the current entry's state when it restores the URL: put the depth back.
        this.stamp();
      }
    });
  }

  /**
   * Back from the current screen: history back when an in-app entry is below, otherwise replace this entry with
   * `fallback` (default Home).
   */
  back(fallback: string = START_URL): void {
    if (this.canGoBack()) this.location.back();
    else void this.router.navigateByUrl(fallback, { replaceUrl: true });
  }

  /**
   * Leave a form / flow once it is done (saved, created, deleted, signed): if `url` is an in-app entry below, go back
   * to it (dropping the form and any step in between, like Android's "pop up to"); otherwise replace the current
   * entry with it. Either way the finished screen doesn't stay in history.
   */
  finish(url: string, extras: Pick<NavigationBehaviorOptions, 'state'> = {}): void {
    const d = this.depth();
    const at = d > 0 ? this.stack.lastIndexOf(url, d - 1) : -1;
    if (at !== -1) this.backTo(at);
    else void this.router.navigateByUrl(url, { ...extras, replaceUrl: true });
  }

  /** Opens a bottom-bar / rail destination without stacking tabs in history (see the class doc). */
  selectTab(url: string): void {
    if (url === this.url) return;
    if (url === START_URL) this.finish(url);
    else void this.router.navigateByUrl(url, { replaceUrl: this.url !== START_URL });
  }

  /**
   * Steps back to the entry at `depth`. Sheets leave same-page entries behind, so a jump can land short: each
   * `popstate` checks the depth it reached and keeps going (sheet entries are skipped by `SheetHistory` first).
   */
  private backTo(depth: number): void {
    this.target = depth;
    this.location.historyGo(depth - this.depth());
  }

  private onPop(state: unknown): void {
    if (this.target === null) return;
    if ((state as Record<string, unknown> | null)?.['muSheet'] !== undefined) return;
    const reached = depthOf(state);
    if (reached > this.target) this.location.historyGo(this.target - reached);
    else this.target = null;
  }

  private onEnd(url: string): void {
    const nav = this.router.currentNavigation();
    const extras = nav?.extras ?? {};
    if (this.url === null) {
      this.depth.set(this.loadDepth);
    } else if (extras.skipLocationChange) {
      return;
    } else if (this.trigger === 'popstate') {
      this.depth.set(this.restoredDepth);
    } else if (!extras.replaceUrl && url !== this.url) {
      // Same rule as the router: a new URL without replaceUrl pushes an entry.
      this.depth.update((d) => d + 1);
      this.stack.length = this.depth();
    }
    this.url = url;
    this.stack[this.depth()] = url;
    this.stamp();
  }

  private stamp(): void {
    const h = this.history;
    if (!h || this.url === null) return;
    if (h.state?.[DEPTH_KEY] === this.depth()) return;
    h.replaceState({ ...(h.state ?? {}), [DEPTH_KEY]: this.depth() }, '');
  }
}

function depthOf(state: unknown): number {
  const v = (state as Record<string, unknown> | null | undefined)?.[DEPTH_KEY];
  return typeof v === 'number' && v >= 0 ? v : 0;
}
