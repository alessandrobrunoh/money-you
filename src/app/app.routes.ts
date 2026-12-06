import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth/guards';
import { SCREENS } from './core/navigation/screens';

/** Screens for signed-out users only: a signed-in user goes to Home. */
const GUEST_ONLY = new Set(['welcome', 'login']);
/** Screens reachable either way (mid-login, links from emails). Everything else needs a session. */
const OPEN = new Set(['login/2fa', 'register', 'verify-email', 'reset-password', 'forgot-password', 'invitations/:token']);

function guardFor(path: string) {
  if (GUEST_ONLY.has(path)) return [guestGuard];
  if (OPEN.has(path)) return [];
  return [authGuard];
}

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  {
    path: 'screens',
    title: 'Schermate · Money You',
    loadComponent: () => import('./core/navigation/screen-index/screen-index').then((m) => m.ScreenIndex),
  },
  {
    path: 'ui',
    title: 'Componenti · Money You',
    loadComponent: () => import('./shared/showcase/showcase-page').then((m) => m.ShowcasePage),
  },
  ...SCREENS.map((s) => ({
    path: s.path,
    title: `${s.title} · Money You`,
    loadComponent: s.load,
    canActivate: guardFor(s.path),
    data: { code: s.code, nav: s.nav, tab: s.tab },
  })),
  { path: '**', redirectTo: 'home' },
];
