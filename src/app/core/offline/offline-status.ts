import { Injectable, computed, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';

/**
 * Whether the app is offline, and since when the data on screen is cached.
 *
 * Offline means the browser says so (`navigator.onLine === false`) or the last API call failed for network reasons
 * and none has succeeded since. `offlineInterceptor` reports each cached answer here; `cachedAt` is the oldest one
 * served for the current screen (falling back to the oldest of this offline spell), so the banner never claims the
 * data is fresher than it is.
 */
@Injectable({ providedIn: 'root' })
export class OfflineStatus {
  /** What the browser reports. */
  readonly browserOnline = signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  /** The last API call failed with a network error (server unreachable, or offline before the browser noticed). */
  private readonly networkDown = signal(false);

  readonly offline = computed(() => !this.browserOnline() || this.networkDown());

  /** Cached answers served while offline: URL → { storedAt, navigation it was served in }. */
  private readonly served = signal<ReadonlyMap<string, { storedAt: number; nav: number }>>(new Map());
  private readonly nav = signal(0);

  /** True when at least one screen is showing cached data. */
  readonly showingCache = computed(() => this.served().size > 0);

  /** The last navigation in which a read had no cached copy. */
  private readonly missedNav = signal(-1);

  /**
   * Epoch ms of the oldest cached data on the current screen, or null when nothing cached is shown. A screen that
   * loaded nothing itself shows the oldest of this offline spell (its data came from earlier screens), unless one
   * of its reads had no cached copy.
   */
  readonly cachedAt = computed<number | null>(() => {
    const all = [...this.served().values()];
    const current = all.filter((s) => s.nav === this.nav());
    if (!current.length && this.missedNav() === this.nav()) return null;
    const shown = current.length ? current : all;
    return shown.length ? Math.min(...shown.map((s) => s.storedAt)) : null;
  });

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.browserOnline.set(true));
      window.addEventListener('offline', () => this.browserOnline.set(false));
    }
    inject(Router)
      .events.pipe(filter((e) => e instanceof NavigationStart))
      .subscribe(() => this.nav.update((n) => n + 1));
  }

  /** An API call succeeded: the network is back. Cached answers stay listed until the screen reloads its data. */
  reportOnline(url: string): void {
    this.networkDown.set(false);
    if (this.served().has(url)) {
      this.served.update((m) => {
        const next = new Map(m);
        next.delete(url);
        return next;
      });
    }
  }

  /** An API call failed for network reasons. */
  reportNetworkError(): void {
    this.networkDown.set(true);
  }

  /** `offlineInterceptor` answered `url` from the cache with data stored at `storedAt`. */
  reportCached(url: string, storedAt: number): void {
    this.served.update((m) => new Map(m).set(url, { storedAt, nav: this.nav() }));
  }

  /** `offlineInterceptor` had no cached answer for a read. */
  reportUncached(): void {
    this.missedNav.set(this.nav());
  }

  /** Forget the cached answers (after a reload of the data, or a sign-out). */
  reset(): void {
    this.served.set(new Map());
  }
}
