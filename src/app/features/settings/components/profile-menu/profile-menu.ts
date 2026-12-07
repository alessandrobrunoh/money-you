import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { THEME_OPTIONS, ThemePreference, ThemeService } from '../../../../core/theme/theme';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';

interface ProfileLink {
  headline: string;
  supporting: string;
  icon: string;
  url: string;
}

/**
 * Profile button for a tab root's top app bar: the signed-in person's avatar. It opens a sheet with their name and
 * email, the active account (switch, manage, family view), the settings screens and "Esci". Signing out goes through
 * `SessionService.logout()`, which ends the session on the server and opens the login screen; like the button in
 * Sicurezza, it does not ask for confirmation.
 *
 * @example
 * <mu-top-app-bar leading="none">
 *   <button mu-icon-button icon="notifications" label="Notifiche"></button>
 *   <mu-profile-menu />
 * </mu-top-app-bar>
 */
@Component({
  selector: 'mu-profile-menu',
  imports: [Avatar, BottomSheet, Button, ButtonGroup, List, ListIcon, ListItem, SectionHeader],
  template: `
    @let me = household.me();
    <button
      type="button"
      class="trigger"
      [attr.aria-label]="'Profilo e impostazioni di ' + me.name"
      aria-haspopup="dialog"
      [attr.aria-expanded]="open()"
      (click)="open.set(true)"
    >
      <mu-avatar [initials]="me.initials" [tone]="me.tone" filled [size]="32" />
    </button>

    <mu-bottom-sheet [(open)]="open" ariaLabel="Profilo e impostazioni" (closed)="onClosed()">
      <div class="who">
        <mu-avatar [initials]="me.initials" [tone]="me.tone" filled [size]="56" [label]="me.name" />
        <div class="who-text">
          <span class="mu-title-l name">{{ me.name }}</span>
          @if (email(); as e) {
            <span class="mu-body-m mu-text-variant email">{{ e }}</span>
          }
        </div>
      </div>

      <mu-section-header variant="label" title="CONTO" />
      <mu-list surface="lowest">
        @for (l of accountLinks(); track l.url) {
          <button mu-list-item type="button" [headline]="l.headline" [supporting]="l.supporting" chevron (click)="go(l.url)">
            <mu-list-icon leading [icon]="l.icon" />
          </button>
        }
      </mu-list>

      <mu-section-header variant="label" title="IMPOSTAZIONI" />
      <mu-list surface="lowest">
        @for (l of settingsLinks; track l.url) {
          <button mu-list-item type="button" [headline]="l.headline" [supporting]="l.supporting" chevron (click)="go(l.url)">
            <mu-list-icon leading [icon]="l.icon" />
          </button>
        }
      </mu-list>

      <mu-section-header variant="label" title="ASPETTO" />
      <mu-button-group
        size="m"
        label="Tema dell'app su questo dispositivo"
        [options]="themeOptions"
        [value]="theme.preference()"
        (valueChange)="theme.set($event)"
      />

      <ng-container actions>
        <button mu-button="outlined" size="m" full icon="logout" type="button" [disabled]="signingOut()" (click)="logout()">
          {{ signingOut() ? 'Uscita…' : 'Esci' }}
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    @use '../../../../shared/ui/state-layer/state-layer' as sl;

    :host {
      display: inline-flex;
    }
    .trigger {
      @include sl.button-reset;
      @include sl.state-layer(var(--mu-on-surface));

      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 48px;
      height: 48px;
      border-radius: 50%;
    }
    .who {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 4px 4px 8px;
    }
    .who-text {
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .name,
    .email {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileMenu {
  protected readonly household = inject(HouseholdStore);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);
  protected readonly themeOptions: ButtonGroupOption<ThemePreference>[] = [...THEME_OPTIONS];

  protected readonly open = signal(false);
  protected readonly signingOut = signal(false);
  /** What to do once the sheet has finished closing (it restores the page scroll it locked). */
  private next: (() => void) | null = null;

  protected readonly email = computed(() => this.session.me()?.user.email ?? '');

  protected readonly accountLinks = computed<ProfileLink[]>(() => {
    const account = this.household.activeAccount();
    const links: ProfileLink[] = [
      { headline: 'Cambia conto', supporting: account.name ? `Ora: ${account.name}` : 'Scegli il conto', icon: 'swap_horiz', url: '/accounts/switch' },
    ];
    if (account.id) {
      links.push({
        headline: 'Gestisci il conto',
        supporting: 'Persone, permessi, chiusura',
        icon: 'manage_accounts',
        url: `/accounts/${account.id}/members`,
      });
      links.push({
        headline: 'Collegamenti',
        supporting: 'Banche, broker ed exchange da cui arrivano i dati',
        icon: 'link',
        url: '/connections',
      });
    }
    links.push({ headline: 'Vista famiglia', supporting: 'Tutti i conti insieme', icon: 'family_restroom', url: '/family' });
    return links;
  });

  protected readonly settingsLinks: ProfileLink[] = [
    { headline: 'Sicurezza e privacy', supporting: 'Password e verifica in due passaggi', icon: 'shield_lock', url: '/settings/security' },
    { headline: 'PIN e blocco', supporting: 'Sblocco di questo dispositivo', icon: 'pin', url: '/settings/device' },
    { headline: 'AI e privacy', supporting: "Dove gira il modello, cosa può fare l'agente", icon: 'stars', url: '/settings/ai-privacy' },
  ];

  protected go(url: string): void {
    this.next = () => void this.router.navigateByUrl(url);
    this.open.set(false);
  }

  protected logout(): void {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    this.next = () => void this.session.logout();
    this.open.set(false);
  }

  protected onClosed(): void {
    const next = this.next;
    this.next = null;
    next?.();
  }
}
