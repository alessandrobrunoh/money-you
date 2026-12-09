import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { EuroPipe } from '../../../../shared/format';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { BudgetApi } from '../../data/budget-api';
import { LoanDto } from '../../data/budget.dto';

/**
 * "Eliminare il prestito?" (5.2, 5.3): says what goes with it (the rate in the fixed costs, the schedule), then
 * deletes it and offers "Annulla" in a snackbar, which records it again with the same terms.
 */
@Component({
  selector: 'mu-loan-delete-sheet',
  imports: [BottomSheet, Button, EuroPipe],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="'Eliminare ' + (loan()?.title ?? 'il prestito') + '?'" (closed)="onClosed()">
      @if (loan(); as l) {
        <p class="mu-body-m mu-text-variant text">
          Il prestito sparisce da Money You con il suo piano di ammortamento.
          @if (l.recurringCostId) {
            Anche la rata di {{ l.instalmentAmount | euro: { decimals: 2 } }} esce dai costi fissi e dal budget.
          }
          Il debito con {{ l.lender }} resta: elimina il prestito solo se è estinto o se l'hai inserito per errore.
        </p>
      }
      @if (error(); as err) {
        <p class="mu-body-s error" role="alert">{{ err }}</p>
      }
      <ng-container actions>
        <button mu-button="outlined" size="m" (click)="open.set(false)">Annulla</button>
        <button mu-button="danger" size="m" icon="delete" [disabled]="busy()" (click)="confirm()">
          {{ busy() ? 'Elimino…' : 'Elimina' }}
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .text {
      margin: 0;
    }
    .error {
      margin: 0;
      color: var(--mu-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoanDeleteSheet {
  private readonly data = inject(BudgetApi);
  private readonly snackbar = inject(Snackbar);

  readonly open = model(false);
  readonly loan = input<LoanDto | null>(null);
  /**
   * Emits after the loan is deleted and the sheet has closed (its history entry is gone), so the page can leave with
   * `replaceUrl`.
   */
  readonly deleted = output<void>();

  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private done = false;

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.error.set(''));
    });
  }

  protected onClosed(): void {
    if (!this.done) return;
    this.done = false;
    this.deleted.emit();
  }

  protected async confirm(): Promise<void> {
    const l = this.loan();
    if (!l || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const restore = await this.data.deleteLoan(l);
      this.done = true;
      this.open.set(false);
      this.snackbar.show(`Prestito «${l.title}» eliminato`, {
        action: 'Annulla',
        onAction: () =>
          void restore().then(
            () => this.snackbar.show(`Prestito «${l.title}» ripristinato`),
            () => this.snackbar.show('Non è stato possibile ripristinare il prestito'),
          ),
      });
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
