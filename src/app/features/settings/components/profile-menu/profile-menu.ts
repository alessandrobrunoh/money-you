import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { THEME_OPTIONS, ThemePreference, ThemeService, appearanceSummary } from '../../../../core/theme/theme';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { PendingApproval, PendingApprovals } from '../../../accounts/data/pending-approvals';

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
      [attr.aria-label]="'Profilo e impostazioni di ' + me.name + (approvals.count() ? ', ' + approvalsLabel() : '')"
      aria-haspopup="dialog"
      [attr.aria-expanded]="open()"
      (click)="openSheet()"
    >
      <mu-avatar [initials]="me.initials" [tone]="me.tone" filled [size]="32" />
      @if (approvals.count()) {
        <span class="dot" aria-hidden="true"></span>
      }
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

      @if (approvals.items().length) {
        <mu-section-header variant="label" title="DA APPROVARE" />
        <mu-list surface="lowest">
          @for (a of approvals.items(); track a.id) {
            <button mu-list-item type="button" [headline]="a.title" [supporting]="a.detail" chevron (click)="decide(a)">
              <mu-list-icon leading [icon]="a.kind === 'plan' ? 'rate_review' : 'draw'" tone="warning" />
            </button>
          }
        </mu-list>
      }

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
      <mu-list surface="lowest" class="appearance-link">
        <button mu-list-item type="button" headline="Colori, stile e contrasto" [supporting]="appearanceSummary()" chevron (click)="go('/settings/appearance')">
          <mu-list-icon leading icon="palette" />
        </button>
      </mu-list>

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

      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 48px;
      height: 48px;
      border-radius: 50%;
    }
    /* Something waits for my signature (PL12). */
    .dot {
      position: absolute;
      top: 8px;
      right: 8px;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--mu-error);
      box-shadow: 0 0 0 2px var(--mu-surface);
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
    .appearance-link {
      margin-top: 8px;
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
  /** "Predefinito · Tonal spot", "Blu · Vivace · contrasto alto", … */
  protected readonly appearanceSummary = computed(() => appearanceSummary(this.theme.appearance()));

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
    links.push(
      { headline: 'Budget del mese', supporting: 'Spese, costi fissi e prestiti', icon: 'account_balance_wallet', url: '/budget' },
      { headline: 'Categorie', supporting: 'Come raggruppi le posizioni', icon: 'category', url: '/home/categories' },
      { headline: 'Vista famiglia', supporting: 'Tutti i conti insieme', icon: 'family_restroom', url: '/family' },
    );
    return links;
  });

  /** One topic per row (O5: two rows both said "privacy"). */
  protected readonly settingsLinks: ProfileLink[] = [
    { headline: 'Sicurezza', supporting: 'Password, verifica in due passaggi, dispositivi', icon: 'shield_lock', url: '/settings/security' },
    { headline: 'PIN e blocco', supporting: 'Sblocco di questo dispositivo', icon: 'pin', url: '/settings/device' },
    { headline: 'Agente AI', supporting: "Dove gira il modello, quali dati vede, cosa può fare", icon: 'stars', url: '/settings/ai-privacy' },
  ];

  /** Plans and requests waiting for my signature, on any account. */
  protected readonly approvals = inject(PendingApprovals);
  protected readonly approvalsLabel = computed(() => {
    const n = this.approvals.count();
    return n === 1 ? '1 cosa da approvare' : `${n} cose da approvare`;
  });

  protected openSheet(): void {
    // Something may have been signed elsewhere (the plan approval screen) since the list was loaded.
    this.approvals.reload();
    this.open.set(true);
  }

  protected decide(item: PendingApproval): void {
    this.next = () => void this.approvals.open(item);
    this.open.set(false);
  }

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
