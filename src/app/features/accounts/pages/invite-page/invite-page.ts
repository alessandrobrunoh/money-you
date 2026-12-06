import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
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
import { INVITE_ROLES, InviteExpiry, InviteRole } from '../../data/accounts.mock';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 8.5 Invita — email, role and access expiry; "Invia invito" returns to the members screen. */
@Component({
  selector: 'mu-invite-page',
  imports: [TopAppBar, Page, Shape, Icon, TextField, SectionHeader, RadioGroup, RadioCard, ButtonGroup, Callout, BottomActions, Button],
  templateUrl: './invite-page.html',
  styleUrl: './invite-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvitePage {
  private readonly household = inject(HouseholdStore);
  private readonly router = inject(Router);

  /** Route param `:id`. */
  readonly id = input<string>('cointestato');

  protected readonly accountName = computed(
    () => this.household.accounts().find((a) => a.id === this.id())?.name ?? 'Cointestato',
  );

  protected readonly email = signal('mamma@email.it');
  protected readonly roles = INVITE_ROLES;
  protected readonly role = signal<InviteRole>('co-owner');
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

  protected pickContact(): void {
    this.email.set('mamma@email.it');
  }

  protected send(): void {
    if (!this.valid()) return;
    void this.router.navigate(['/accounts', this.id() ?? 'cointestato', 'members']);
  }
}
