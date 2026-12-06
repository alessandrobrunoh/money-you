import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Page } from '../../../../shared/ui/page/page';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Shape } from '../../../../shared/ui/shape/shape';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AccountsApi } from '../../data/accounts-api';
import { CreatedInvitation, InvitationDto } from '../../data/accounts.dto';
import { INVITE_ROLES, InviteExpiry, InviteRole, expiresIn, invitationRoleLabel } from '../../data/accounts.config';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Contact Picker API (Chrome on Android); not in the DOM typings yet. */
interface ContactsManager {
  select(props: ['email'], opts?: { multiple: boolean }): Promise<{ email?: string[] }[]>;
}

/**
 * 8.5 Invita — email, role and access expiry. "Invia invito" creates the invitation
 * (`POST /accounts/{id}/invitations`; the server emails the link to the invitee) and shows the single-use link so
 * it can also be shared by hand; "Fatto" returns to the members screen. Pending invitations of the account are
 * listed below and can be revoked. Roles are limited to the ones the account accepts (co-owner on joint accounts,
 * guardian on child accounts).
 */
@Component({
  selector: 'mu-invite-page',
  imports: [
    TopAppBar, Page, Shape, Icon, TextField, SectionHeader, RadioGroup, RadioCard, ButtonGroup, Callout, BottomActions,
    Button, BottomSheet, StrongAuthSheet,
  ],
  templateUrl: './invite-page.html',
  styleUrl: './invite-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvitePage {
  private readonly household = inject(HouseholdStore);
  private readonly session = inject(SessionService);
  private readonly api = inject(AccountsApi);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly auth = viewChild.required(StrongAuthSheet);

  /** Route param `:id` (account UUID). */
  readonly id = input<string>();
  /** Query param `?role=` preselecting a role (8.3 "Condiviso in lettura" passes `readonly`). */
  readonly role = input<InviteRole>();

  private readonly account = computed(() => this.household.accountRows().find((a) => a.id === this.id()));
  protected readonly accountName = computed(() => this.account()?.name ?? '');
  protected readonly canManage = computed(() => !!this.id() && this.session.can('members.manage', this.id()));

  protected readonly email = signal('');
  protected readonly roles = computed(() => {
    const account = this.account();
    // Non-holder managers may only invite viewers (backend rule).
    const holder = account?.role === 'owner' || account?.role === 'co_owner';
    return INVITE_ROLES.filter((r) => !account || r.kinds.includes(account.kind)).filter(
      (r) => holder || r.role === 'viewer',
    );
  });
  protected readonly selectedRole = linkedSignal<InviteRole>(() => {
    const roles = this.roles();
    const preset = this.role();
    return roles.find((r) => r.value === preset)?.value ?? roles[0]?.value ?? 'readonly';
  });
  protected readonly expiry = signal<InviteExpiry>('never');
  protected readonly expiryOptions: ButtonGroupOption<InviteExpiry>[] = [
    { value: 'never', label: 'Mai' },
    { value: '30d', label: '30 giorni' },
    { value: 'fiscal', label: 'Anno fiscale' },
  ];

  protected readonly valid = computed(() => EMAIL.test(this.email().trim()));
  protected readonly emailError = computed(() => (this.email() && !this.valid() ? 'Email non valida' : null));
  /** "Mamma" from "mamma@email.it". */
  protected readonly invitee = computed(() => {
    if (!this.valid()) return 'La persona invitata';
    const local = this.email().trim().split('@')[0]!.split(/[._-]/)[0]!;
    return local.charAt(0).toUpperCase() + local.slice(1);
  });

  protected readonly canPickContact = 'contacts' in (this.document.defaultView?.navigator ?? {});

  // Pending invitations.
  private readonly invitationsRes = this.api.invitationsResource(() => this.id());
  protected readonly pending = computed(() =>
    (this.invitationsRes.hasValue() ? this.invitationsRes.value() : []).map((i) => ({
      ...i,
      roleLabel: invitationRoleLabel(i.role, i.permissionOverrides),
      expires: expiresIn(i.inviteExpiresAt),
    })),
  );
  protected readonly revoking = signal<string | null>(null);

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly created = signal<CreatedInvitation | null>(null);
  protected readonly createdOpen = computed(() => this.created() !== null);
  protected readonly createdLink = computed(() => {
    const c = this.created();
    return c ? `${this.document.location.origin}${c.link}` : '';
  });
  protected readonly createdExpires = computed(() => {
    const c = this.created();
    return c ? expiresIn(c.inviteExpiresAt) : '';
  });
  protected readonly copied = signal(false);

  protected async pickContact(): Promise<void> {
    const contacts = (this.document.defaultView?.navigator as unknown as { contacts?: ContactsManager }).contacts;
    if (!contacts) return;
    try {
      const [picked] = await contacts.select(['email'], { multiple: false });
      const email = picked?.email?.[0];
      if (email) this.email.set(email);
    } catch {
      // Picker dismissed or not allowed: keep what was typed.
    }
  }

  protected async send(): Promise<void> {
    const id = this.id();
    const option = this.roles().find((r) => r.value === this.selectedRole());
    if (!this.valid() || !id || !option || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const created = await this.auth().run(() =>
        this.api.createInvitation(id, {
          email: this.email().trim(),
          role: option.role,
          permissionOverrides: option.overrides,
          accessExpiry: this.expiry(),
        }),
      );
      if (!created) return;
      this.copied.set(false);
      this.created.set(created);
      this.invitationsRes.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async copyLink(): Promise<void> {
    try {
      await this.document.defaultView?.navigator.clipboard.writeText(this.createdLink());
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  protected async revoke(invitation: InvitationDto): Promise<void> {
    const id = this.id();
    if (!id || this.revoking()) return;
    this.revoking.set(invitation.id);
    this.error.set(null);
    try {
      await this.api.revokeInvitation(id, invitation.id);
      this.invitationsRes.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.revoking.set(null);
    }
  }

  /** Close the "invito creato" sheet and go back to the members screen. */
  protected done(): void {
    this.created.set(null);
    void this.router.navigate(['/accounts', this.id(), 'members']);
  }
}
