import { HttpErrorResponse, HttpHeaders, HttpInterceptorFn, HttpRequest, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, tap, throwError } from 'rxjs';
import { API_BASE } from '../api/api-client';
import { isNetworkFailure } from '../api/api-error';
import { SessionService } from '../auth/session';
import { OfflineCache } from './offline-cache';
import { OfflineStatus } from './offline-status';

/** Header set on a response answered from the offline cache: when the server sent it (ISO 8601). */
export const OFFLINE_CACHED_AT = 'X-Mu-Offline-Cached-At';

/**
 * GET paths that are never cached: everything under `/auth/` except the profile (`/auth/me`, needed to stay signed in
 * offline), invitation links (they carry a token), and anything that names a secret.
 */
const NEVER_CACHE = [/^\/auth\/(?!me$)/, /^\/invitations\//, /token|secret|password|recovery|totp|mfa|otp|credential/i];

function apiPath(req: HttpRequest<unknown>): string {
  return req.url.slice(API_BASE.length).split('?')[0];
}

function cacheable(req: HttpRequest<unknown>): boolean {
  if (req.method !== 'GET' || req.responseType !== 'json' || !req.url.startsWith(`${API_BASE}/`)) return false;
  const path = apiPath(req);
  const query = req.urlWithParams.split('?')[1] ?? '';
  return !NEVER_CACHE.some((re) => re.test(path) || (re.flags.includes('i') && re.test(query)));
}

function browserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * A synthetic network error shaped like an API error (`network` + `details.offline`), so code that already handles
 * `network` keeps working and `errorMessage` / the error state can say why.
 */
function offlineError(req: HttpRequest<unknown>, message: string, offline: 'readonly' | 'uncached'): HttpErrorResponse {
  return new HttpErrorResponse({
    status: 0,
    statusText: 'Offline',
    url: req.urlWithParams,
    error: { error: { code: 'network', message, details: { offline } } },
  });
}

/**
 * Lets the app be consulted offline (read only), on top of `authInterceptor`.
 *
 * - GET under `/api/v1/` is network first, exactly as before. A successful JSON answer is also written, encrypted,
 *   to `OfflineCache` for the signed-in user (keyed by URL with its query).
 * - When a GET fails for network reasons (status 0, or the service worker's 504), or the browser already reports
 *   being offline (no point trying), the cached answer is returned instead, with the `X-Mu-Offline-Cached-At` header, and `OfflineStatus` shows the banner. Without a cached answer
 *   the request fails with code `network` and `details.offline: 'uncached'`, which the error state explains.
 * - Any other method fails at once while the browser is offline, with code `network`, `details.offline: 'readonly'`
 *   and the message "Sei offline: le modifiche non sono disponibili", instead of waiting for the network.
 *
 * Stale data is never served while the network answers: the cache is read only after a network failure.
 */
export const offlineInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(API_BASE)) return next(req);
  const status = inject(OfflineStatus);

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (browserOffline()) {
      const signIn = /^\/auth\/(login|register|password|verify-email)/.test(apiPath(req));
      const message = signIn
        ? 'Sei offline: per accedere serve la connessione'
        : 'Sei offline: le modifiche non sono disponibili';
      return throwError(() => offlineError(req, message, 'readonly'));
    }
    return next(req);
  }

  const cache = inject(OfflineCache);
  // The cache belongs to the user of the token this request is sent with.
  const owner = cacheable(req) ? inject(SessionService).userId() : null;
  const url = req.urlWithParams;
  const generation = cache.generation;

  const fromCache = (owner: string) =>
    from(cache.get(owner, url)).pipe(
      switchMap((hit) => {
        if (!hit) {
          status.reportUncached();
          return throwError(() => offlineError(req, 'Server non raggiungibile', 'uncached'));
        }
        status.reportCached(url, hit.storedAt);
        return [
          new HttpResponse({
            body: hit.body,
            status: 200,
            statusText: 'OK',
            url,
            headers: new HttpHeaders({ [OFFLINE_CACHED_AT]: new Date(hit.storedAt).toISOString() }),
          }),
        ];
      }),
    );

  // The browser knows it is offline: skip a request that can only fail (and its console noise).
  if (owner && browserOffline()) {
    status.reportNetworkError();
    return fromCache(owner);
  }

  return next(req).pipe(
    tap((event) => {
      if (!(event instanceof HttpResponse)) return;
      status.reportOnline(url);
      if (owner && event.ok && event.body !== null && typeof event.body === 'object') {
        void cache.put(owner, url, event.body, generation);
      }
    }),
    catchError((err: unknown) => {
      if (!isNetworkFailure(err)) return throwError(() => err);
      status.reportNetworkError();
      return owner ? fromCache(owner) : throwError(() => err);
    }),
  );
};
