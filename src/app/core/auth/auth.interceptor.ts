import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { API_BASE } from '../api/api-client';
import { SessionService } from './session';

/** Endpoints that must not carry a token or trigger a refresh (exact paths). */
const PUBLIC = new Set([
  '/auth/login',
  '/auth/login/mfa',
  '/auth/register',
  '/auth/refresh',
  '/auth/password/forgot',
  '/auth/password/reset',
  '/auth/verify-email',
  '/health',
]);

function isApi(req: HttpRequest<unknown>): boolean {
  return req.url.startsWith(API_BASE);
}

function isPublic(req: HttpRequest<unknown>): boolean {
  const path = req.url.slice(API_BASE.length).split('?')[0];
  // The invitation preview is public; accepting or declining it needs the invitee to be signed in.
  return PUBLIC.has(path) || (req.method === 'GET' && /^\/invitations\/[^/]+$/.test(path));
}

function withToken(req: HttpRequest<unknown>, token: string | null): HttpRequest<unknown> {
  return token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
}

/**
 * Adds `Authorization: Bearer` to API calls. A token known to be expired is refreshed before the call, so reopening
 * the app after a while does not log a 401 for `/auth/me`. On a 401 it still refreshes once (shared across
 * concurrent requests) and retries; if that fails the session expires and the app goes back to the login page.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApi(req) || isPublic(req)) return next(req);
  const session = inject(SessionService);

  // A failed early refresh falls through to the normal path: the 401 below ends the session as before.
  const send = session.accessTokenStale()
    ? from(session.refresh()).pipe(switchMap(() => next(withToken(req, session.accessToken()))))
    : next(withToken(req, session.accessToken()));

  return send.pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse) || err.status !== 401) return throwError(() => err);
      return from(session.refresh()).pipe(
        switchMap((ok) => {
          if (!ok) {
            void session.expire();
            return throwError(() => err);
          }
          return next(withToken(req, session.accessToken()));
        }),
      );
    }),
  );
};
