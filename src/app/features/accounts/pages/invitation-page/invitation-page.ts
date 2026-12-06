import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { ROLE_LABEL } from '../../../../core/api/models';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Media } from '../../../../shared/ui/media/media';
import { Page } from '../../../../shared/ui/page/page';
import { Shape } from '../../../../shared/ui/shape/shape';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AccountsApi } from '../../data/accounts-api';
import {
  ACCOUNT_KIND_VISUAL,
  INVITATION_ROLE_NOTE,
  INVITE_ROLES,
  ROLE_DESCRIPTION,
  accountErrorMessage,
  expiresIn,
  invitationClosed,
  toneOf,
} from '../../data/accounts.config';

/**
 * 8.7 Invito ricevuto — the emailed link `/invitations/:token`, open with or without a session. The public preview
 * (`GET /invitations/{token}`) shows who invites, to which account and with which role.
 *
 * - Signed out: "Accedi per accettare" / "Crea un account" carry `returnUrl` back here and the invited address.
 * - Signed in with the invited address: "Accetta" (`POST …/accept`) reloads the household, switches to the account
 *   just joined and opens Home; "Rifiuta" (`POST …/decline`) tells the inviter.
 * - Signed in with another address: the server would refuse, so the page offers to sign in with the right one.
 */
@Component({
  selector: 'mu-invitation-page',
  imports: [
    RouterLink, TopAppBar, Page, Shape, Icon, Card, Media, List, ListItem, ListIcon, Avatar, Callout, BottomActions,
    Button,
  ],
  templateUrl: './invitation-page.html',
  styleUrl: './invitation-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvitationPage {
  private readonly api = inject(AccountsApi);
  private readonly session = inject(SessionService);
  private readonly household = inject(HouseholdStore);
  private readonly router = inject(Router);

  /** Route param `:token`: the secret of the invitation link. */
  readonly token = input<string>();

  private readonly previewRes = this.api.invitationPreviewResource(() => this.token());
  private readonly preview = computed(() => (this.previewRes.hasValue() ? this.previewRes.value() : null));

  protected readonly loading = computed(() => !!this.token() && !this.preview() && this.previewRes.isLoading());
  protected readonly loadError = computed(() => {
    if (!this.token()) return 'Il link è incompleto: aprilo di nuovo dall\'email.';
    const err = this.previewRes.error();
    if (!err) return null;
    const e = ApiError.from(err);
    return e.status === 404 ? 'Questo link non corrisponde a nessun invito: controlla di averlo copiato per intero.' : errorMessage(e);
  });

  protected readonly signedIn = this.session.isAuthenticated;
  protected readonly myEmail = computed(() => this.session.me()?.user.email ?? '');

  protected readonly view = computed(() => {
    const p = this.preview();
    if (!p) return null;
    const inviter = p.inviter?.displayName ?? 'Qualcuno';
    return {
      title: `${inviter} ti ha invitato`,
      subtitle: `Accesso al conto ${p.accountName} · ${p.householdName}`,
      inviter: p.inviter,
      inviterName: inviter,
      inviterTone: toneOf(p.inviter?.color),
      household: p.householdName,
      account: { name: p.accountName, ...ACCOUNT_KIND_VISUAL[p.accountKind] },
      role: {
        label: ROLE_LABEL[p.role],
        description: ROLE_DESCRIPTION[p.role],
        icon: INVITE_ROLES.find((r) => r.role === p.role && !r.overrides)?.icon ?? 'person',
        note: INVITATION_ROLE_NOTE[p.role],
      },
      email: p.email,
      expires: expiresIn(p.inviteExpiresAt),
      pending: p.status === 'pending',
      closed: invitationClosed(p.status, inviter),
    };
  });

  /** Signed in, but not with the address the invitation was sent to. */
  protected readonly wrongUser = computed(() => {
    const v = this.view();
    return !!v && this.signedIn() && this.myEmail().toLowerCase() !== v.email.toLowerCase();
  });

  /** Query of the sign-in / sign-up links: come back here, with the invited address filled in. */
  protected readonly authQuery = computed(() => ({
    returnUrl: `/invitations/${this.token() ?? ''}`,
    ...(this.view()?.email ? { email: this.view()!.email } : {}),
  }));

  protected readonly busy = signal<'accept' | 'decline' | 'switch' | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly declined = signal(false);

  protected async accept(): Promise<void> {
    const token = this.token();
    if (!token || this.busy()) return;
    this.busy.set('accept');
    this.error.set(null);
    try {
      const account = await this.api.acceptInvitation(token);
      // Switching also moves the active household, so the reloaded profile lists the account just joined.
      await this.session.switchAccount(account.id);
      this.household.reload();
      await this.router.navigateByUrl('/home');
    } catch (err) {
      this.fail(err);
    } finally {
      this.busy.set(null);
    }
  }

  protected async decline(): Promise<void> {
    const token = this.token();
    if (!token || this.busy()) return;
    this.busy.set('decline');
    this.error.set(null);
    try {
      await this.api.declineInvitation(token);
      this.declined.set(true);
    } catch (err) {
      this.fail(err);
    } finally {
      this.busy.set(null);
    }
  }

  /** Signed in as someone else: sign out, then sign in with the invited address and come back. */
  protected async switchUser(): Promise<void> {
    if (this.busy()) return;
    this.busy.set('switch');
    const queryParams = this.authQuery();
    try {
      await this.session.logout();
      await this.router.navigate(['/login'], { queryParams });
    } finally {
      this.busy.set(null);
    }
  }

  private fail(err: unknown): void {
    const e = ApiError.from(err);
    if (e.status === 403 && e.message === 'invitation_email_mismatch') {
      this.error.set(`Questo invito è per ${this.view()?.email ?? 'un altro indirizzo'}: accedi con quell'email.`);
      return;
    }
    this.error.set(accountErrorMessage(e));
    // Accepted, declined or revoked meanwhile: show the current state.
    if (e.code === 'conflict') this.previewRes.reload();
  }
}
