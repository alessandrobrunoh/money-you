import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { NavigationBar, NavigationBarItem } from './shared/ui/navigation-bar/navigation-bar';
import { SnackbarHost } from './shared/ui/snackbar/snackbar';
import { NavTab } from './core/navigation/screens';
import { HouseholdStore } from './core/data/household-store';
import { OfflineBanner } from './core/offline/offline-banner';
import { ThemeService } from './core/theme/theme';
import { bindAmountMask } from './shared/format/privacy';

interface ShellState {
  /** Bottom navigation bar (phones and tablets): tab roots only. */
  bar: boolean;
  /** App screen (not access / onboarding): navigation rail on wide windows, wider content column. */
  app: boolean;
  tab?: NavTab;
}

/** Access and onboarding screens: a phone-width column without navigation at every size. */
const NO_CHROME = new Set([
  'welcome',
  'onboarding/plan',
  'onboarding/connect',
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'verify-email',
  'login/2fa',
  'profiles',
  'unlock',
  'invitations/:token',
]);

/** Tab of a screen that has none in `SCREENS` (details, forms), from its first URL segment, for the rail. */
const TAB_OF_SECTION: Record<string, NavTab> = {
  positions: 'positions',
  connections: 'positions',
  plans: 'plans',
  goals: 'goals',
  agent: 'agent',
};

/**
 * App shell. Window size classes (M3):
 * - compact (< 600px): the phone column, bottom navigation bar on tab roots;
 * - medium (600–839px): a wider single column, same bottom bar;
 * - expanded (≥ 840px): navigation rail on the left on every app screen, content centred up to 840px.
 * Access / onboarding screens stay a phone-width column everywhere. The width lives in `--mu-frame-width` on
 * `.frame`, so floating FABs, sheets and the snackbar (all inside it) follow the column.
 */
@Component({
  selector: 'mu-root',
  imports: [RouterOutlet, NavigationBar, SnackbarHost, OfflineBanner],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly router = inject(Router);

  constructor() {
    // "Nascondi importi" masks every amount printed through the shared format layer, on every screen.
    bindAmountMask(inject(HouseholdStore).hideAmounts);
    // Light / dark preference of this device (also follows the system while it is "Sistema").
    inject(ThemeService);
  }

  protected readonly tabs: NavigationBarItem[] = [
    { id: 'home', label: 'Home', icon: 'home', link: '/home' },
    { id: 'positions', label: 'Posizioni', icon: 'account_balance_wallet', link: '/positions' },
    { id: 'plans', label: 'Piani', icon: 'pie_chart', link: '/plans' },
    { id: 'goals', label: 'Obiettivi', icon: 'flag', link: '/goals' },
    { id: 'agent', label: 'Agente', icon: 'stars', link: '/agent' },
  ];

  protected readonly shell = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => this.readState(this.router.routerState.snapshot.root, e.urlAfterRedirects)),
    ),
    { initialValue: { bar: false, app: false } as ShellState },
  );

  private readState(route: ActivatedRouteSnapshot, url: string): ShellState {
    let r = route;
    while (r.firstChild) r = r.firstChild;
    const path = r.routeConfig?.path ?? '';
    const app = !!r.data['code'] && !NO_CHROME.has(path);
    const section = url.split(/[/?#]/)[1] ?? '';
    return { bar: !!r.data['nav'], app, tab: r.data['tab'] ?? (app ? (TAB_OF_SECTION[section] ?? 'home') : undefined) };
  }
}
