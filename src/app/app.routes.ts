import { Routes } from '@angular/router';
import { SCREENS } from './core/navigation/screens';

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
    data: { code: s.code, nav: s.nav, tab: s.tab },
  })),
  { path: '**', redirectTo: 'home' },
];
