import {
  ApplicationConfig,
  LOCALE_ID,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import localeIt from '@angular/common/locales/it';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling, withViewTransitions } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth/auth.interceptor';
import { offlineInterceptor } from './core/offline/offline.interceptor';
import { SessionService } from './core/auth/session';
import { provideAppUpdates } from './core/pwa/app-updates';
import { NavigationHistory } from './core/navigation/navigation-history';
import { provideTouchContextMenuGuard } from './core/touch/touch-context-menu';

registerLocaleData(localeIt);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // The offline interceptor wraps the auth one, so it sees the final outcome (after any token refresh).
    provideHttpClient(withFetch(), withInterceptors([offlineInterceptor, authInterceptor])),
    // Restore the saved session (refreshing tokens if needed) before the first navigation runs the guards.
    provideAppInitializer(() => inject(SessionService).restore()),
    // Start recording in-app history before the first navigation (it reads the depth a reload left in history.state).
    provideAppInitializer(() => void inject(NavigationHistory)),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withViewTransitions(),
      // Back/forward restore the previous scroll position (list → detail → back); new navigations start at the top.
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
    { provide: LOCALE_ID, useValue: 'it-IT' },
    // PWA: app shell, every lazy chunk, assets and fonts work offline. The service worker never caches API calls:
    // the read cache of API answers is `OfflineCache`, encrypted in IndexedDB (see `offlineInterceptor`).
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    provideAppUpdates(),
    // Long press on touch opens no browser menu / drag preview (except in fields and `.mu-selectable` text).
    provideTouchContextMenuGuard(),
  ],
};
