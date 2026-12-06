import { EnvironmentProviders, Injectable, inject, provideAppInitializer, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Keeps the installed PWA up to date. The service worker downloads a new version in the background; once it is
 * ready, the next in-app navigation becomes a full page load of that URL, so the switch happens between screens and
 * never discards what the user is typing. It also checks for updates when the app comes back to the foreground and
 * every few hours, and reloads if the cached version is broken (unrecoverable state).
 */
@Injectable({ providedIn: 'root' })
export class AppUpdates {
  private readonly sw = inject(SwUpdate);
  private readonly router = inject(Router);

  /** True once a new version is downloaded and will be used from the next navigation. */
  readonly updateReady = signal(false);

  start(): void {
    if (!this.sw.isEnabled) return;

    this.sw.versionUpdates
      .pipe(filter((e): e is VersionReadyEvent => e.type === 'VERSION_READY'))
      .subscribe(() => this.updateReady.set(true));

    this.sw.unrecoverable.subscribe(() => document.location.reload());

    this.router.events.pipe(filter((e) => e instanceof NavigationStart)).subscribe((e) => {
      if (this.updateReady()) document.location.assign(e.url);
    });

    const check = () => void this.sw.checkForUpdate().catch(() => undefined);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
    setInterval(check, CHECK_EVERY_MS);
  }

  /** Switch to the downloaded version right away (for an explicit "Aggiorna" action). */
  applyNow(): void {
    document.location.reload();
  }
}

export function provideAppUpdates(): EnvironmentProviders {
  return provideAppInitializer(() => inject(AppUpdates).start());
}
