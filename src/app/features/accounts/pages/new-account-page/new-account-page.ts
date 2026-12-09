import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { HouseholdStore } from '../../../../core/data/household-store';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { StepIndicator } from '../../../../shared/ui/step-indicator/step-indicator';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AccountsApi } from '../../data/accounts-api';
import { ACCOUNT_TYPES, AccountType, toneOf } from '../../data/accounts.config';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';

/** Example names shown as the placeholder, by kind of account. */
const NAME_EXAMPLES: Record<AccountType, string> = {
  personal: 'Es. Risparmi',
  joint: 'Es. Casa e viaggi',
  child: 'Es. Il conto di Sofia',
  readonly: 'Es. Per il commercialista',
  sandbox: 'Es. Prove di trading',
};

/** Beneficiary option for a child not yet in the household. */
const NEW_CHILD = 'new';

/**
 * 8.3 Nuovo conto (passo 1 di 2) — account type and name; the CTA follows the chosen type. "Continua" creates the
 * account (`POST /accounts`), reloads the household, switches to the new account and opens the next step:
 * Home (personal, simulation), the invitation (joint; read-only = a personal account shared with a viewer) or the
 * child account. A child account needs a minor of the household as beneficiary: pick one, or add one first
 * (`POST /household/persons`).
 */
@Component({
  selector: 'mu-new-account-page',
  imports: [
    TopAppBar, Page, StepIndicator, RadioGroup, RadioCard, ListIcon, Avatar, SectionHeader, TextField, BottomActions,
    Button, StrongAuthSheet, ActionHint,
  ],
  templateUrl: './new-account-page.html',
  styleUrl: './new-account-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewAccountPage {
  private readonly router = inject(Router);
  private readonly household = inject(HouseholdStore);
  private readonly api = inject(AccountsApi);
  private readonly auth = viewChild.required(StrongAuthSheet);

  protected readonly types = ACCOUNT_TYPES;
  /** Nothing chosen up front (F6): the person picks the kind, and the name starts empty with an example. */
  protected readonly type = signal<AccountType | null>(null);
  protected readonly name = signal('');

  protected readonly selected = computed(() => this.types.find((t) => t.value === this.type()) ?? null);
  protected readonly namePlaceholder = computed(() => NAME_EXAMPLES[this.type() ?? 'personal']);
  protected readonly nameError = computed(() =>
    this.attempted() && !this.name().trim() ? 'Dai un nome al conto' : null,
  );
  /** Why "Continua" cannot go on yet; empty when it can. */
  protected readonly nextReason = computed(() =>
    !this.selected() ? 'Scegli per chi è il conto' : !this.name().trim() ? 'Dai un nome al conto' : '',
  );

  /** The only other adult of the household with a login, if there is exactly one ("invita Mamma"). */
  private readonly partner = computed(() => {
    const others = this.household
      .personRows()
      .filter((p) => !p.isMe && p.kind === 'adult' && p.householdRole !== 'external');
    return others.length === 1 ? others[0]!.displayName : null;
  });
  protected readonly cta = computed(() => {
    const t = this.selected();
    if (!t) return 'Continua';
    return t.value === 'joint' && this.partner() ? `${t.cta} ${this.partner()}` : t.cta;
  });

  // Child account: beneficiary.
  protected readonly newChild = NEW_CHILD;
  protected readonly minors = computed(() =>
    this.household
      .personRows()
      .filter((p) => p.kind === 'minor' && (p.age === null || p.age < 18))
      .map((p) => ({ ...p, tone: toneOf(p.color) })),
  );
  protected readonly beneficiary = linkedSignal(() => this.minors()[0]?.id ?? NEW_CHILD);
  protected readonly childName = signal('');
  protected readonly childBirth = signal('');
  protected readonly childNameError = computed(() =>
    this.attempted() && !this.childName().trim() ? 'Scrivi il nome del figlio' : null,
  );
  protected readonly childBirthError = computed(() =>
    this.attempted() && !this.childBirth() ? 'Serve la data di nascita' : null,
  );
  private readonly attempted = signal(false);

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async next(): Promise<void> {
    const t = this.selected();
    if (!t || this.busy()) return;
    if (!this.name().trim()) {
      this.attempted.set(true);
      return;
    }
    const addingChild = t.kind === 'child' && this.beneficiary() === NEW_CHILD;
    if (addingChild && (!this.childName().trim() || !this.childBirth())) {
      this.attempted.set(true);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      let beneficiaryPersonId: string | undefined;
      if (t.kind === 'child') {
        beneficiaryPersonId = addingChild
          ? await this.api.addPerson({ displayName: this.childName().trim(), birthDate: this.childBirth(), kind: 'minor' })
          : this.beneficiary();
      }
      const account = await this.auth().run(() =>
        this.api.createAccount({ name: this.name().trim(), kind: t.kind, beneficiaryPersonId }),
      );
      if (!account) return;
      this.household.reload();
      this.household.switchTo(account.id);
      switch (t.value) {
        case 'joint':
          await this.router.navigate(['/accounts', account.id, 'invite'], { replaceUrl: true });
          break;
        case 'readonly':
          await this.router.navigate(['/accounts', account.id, 'invite'], { queryParams: { role: 'readonly' }, replaceUrl: true });
          break;
        case 'child':
          await this.router.navigate(['/accounts', 'child', account.id], { replaceUrl: true });
          break;
        default:
          await this.router.navigateByUrl('/home', { replaceUrl: true });
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
