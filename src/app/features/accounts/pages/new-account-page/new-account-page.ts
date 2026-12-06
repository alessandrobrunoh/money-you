import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ProgressBar } from '../../../../shared/charts';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { ACCOUNT_TYPES, AccountType } from '../../data/accounts.mock';

/** 8.3 Nuovo conto (passo 1 di 2) — account type and name; the CTA follows the chosen type. */
@Component({
  selector: 'mu-new-account-page',
  imports: [TopAppBar, Page, ProgressBar, RadioGroup, RadioCard, ListIcon, TextField, BottomActions, Button],
  templateUrl: './new-account-page.html',
  styleUrl: './new-account-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewAccountPage {
  private readonly router = inject(Router);

  protected readonly types = ACCOUNT_TYPES;
  protected readonly type = signal<AccountType>('joint');
  protected readonly name = signal('Casa e viaggi');

  protected readonly selected = computed(() => this.types.find((t) => t.value === this.type()) ?? this.types[1]!);
  protected readonly nameError = computed(() => (this.name().trim() ? null : 'Dai un nome al conto'));

  protected next(): void {
    if (this.nameError()) return;
    void this.router.navigateByUrl(this.selected().next);
  }
}
