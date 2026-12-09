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
  nav: boolean;
  tab?: NavTab;
}

/** App shell: a phone-width frame with the routed screen, the bottom navigation bar and the snackbar. */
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
      map(() => this.readState(this.router.routerState.snapshot.root)),
    ),
    { initialValue: { nav: false } as ShellState },
  );

  private readState(route: ActivatedRouteSnapshot): ShellState {
    let r = route;
    while (r.firstChild) r = r.firstChild;
    return { nav: !!r.data['nav'], tab: r.data['tab'] };
  }
}
