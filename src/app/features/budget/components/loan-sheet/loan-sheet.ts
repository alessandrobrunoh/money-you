import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { formatEuro, formatInputAmount } from '../../../../shared/format';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { BudgetApi } from '../../data/budget-api';
import { LoanDto, LoanUpdate } from '../../data/budget.dto';
import { parseItNumber } from '../../data/budget-format';

/** The server accepts up to 600 monthly instalments (50 years). */
const MAX_INSTALMENTS = 600;
const NO_ERRORS = { title: '', lender: '', principal: '', tan: '', taeg: '', instalments: '', instalment: '', firstDue: '' };

/** French-amortisation instalment, the same formula the server uses, shown as a hint while editing. */
function frenchInstalment(principal: number, tanPct: number, n: number): number {
  if (principal <= 0 || n <= 0) return 0;
  const r = tanPct / 100 / 12;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

/** A rate as typed in Italian, with all its decimals (`3.125` → `"3,125"`), so an untouched field patches nothing. */
const rateText = (v: number) => String(v).replace('.', ',');

/**
 * "Modifica prestito" (5.3): name, lender and contract terms, saved with `PATCH /loans/{id}` (only the changed
 * fields). The server recomputes residual and schedule and keeps the linked fixed cost in step.
 */
@Component({
  selector: 'mu-loan-sheet',
  imports: [BottomSheet, Button, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Modifica prestito">
      <mu-text-field label="Nome" placeholder="Es. Mutuo casa" [maxlength]="120" strong [error]="errors().title" [(value)]="title" />
      <mu-text-field label="Banca o finanziaria" placeholder="Es. Banca Esempio" [maxlength]="120" [error]="errors().lender" [(value)]="lender" />
      <mu-text-field label="Importo finanziato" inputmode="decimal" prefix="€" [error]="errors().principal" [(value)]="principal" />
      <div class="pair">
        <mu-text-field label="TAN" inputmode="decimal" suffix="%" [error]="errors().tan" [(value)]="tan" />
        <mu-text-field label="TAEG" inputmode="decimal" suffix="%" [error]="errors().taeg" [(value)]="taeg" />
      </div>
      <div class="pair">
        <mu-text-field label="Numero di rate" inputmode="numeric" suffix="mesi" [error]="errors().instalments" [(value)]="instalments" />
        <mu-text-field label="Prima rata" type="date" [error]="errors().firstDue" [(value)]="firstDue" />
      </div>
      <mu-text-field
        label="Rata del contratto"
        inputmode="decimal"
        prefix="€"
        [supportingText]="instalmentHint()"
        [error]="errors().instalment"
        [(value)]="instalment"
      />

      @if (error(); as err) {
        <span class="action-error" role="alert">{{ err }}</span>
      }

      <ng-container actions>
        <button mu-button="text" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" [disabled]="busy()" (click)="save()">{{ busy() ? 'Salvo…' : 'Salva' }}</button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .action-error {
      display: block;
      font-size: 12px;
      color: var(--mu-error);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoanSheet {
  private readonly data = inject(BudgetApi);
  private readonly snackbar = inject(Snackbar);

  readonly open = model(false);
  /** The loan to edit. Read when the sheet opens. */
  readonly loan = input<LoanDto | null>(null);
  /** Emits the updated loan after a successful save. */
  readonly saved = output<LoanDto>();

  protected readonly title = signal('');
  protected readonly lender = signal('');
  protected readonly principal = signal('');
  protected readonly tan = signal('');
  protected readonly taeg = signal('');
  protected readonly instalments = signal('');
  protected readonly instalment = signal('');
  protected readonly firstDue = signal('');

  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** Field errors show after the first "Salva", then follow the fields live. */
  private readonly attempted = signal(false);

  private readonly values = computed(() => ({
    principal: parseItNumber(this.principal()),
    tan: parseItNumber(this.tan()),
    taeg: parseItNumber(this.taeg()),
    instalments: parseItNumber(this.instalments()),
    instalment: parseItNumber(this.instalment()),
  }));

  private readonly fieldErrors = computed(() => {
    const v = this.values();
    const rate = (x: number | null, text: string) =>
      !text.trim() ? 'Inserisci il tasso' : x === null || x < 0 || x > 100 ? 'Il tasso va da 0 a 100%' : '';
    return {
      title: this.title().trim() ? '' : 'Dai un nome al prestito',
      lender: this.lender().trim() ? '' : 'Scrivi la banca o la finanziaria',
      principal: v.principal === null || v.principal <= 0 ? 'Inserisci un importo maggiore di zero' : '',
      tan: rate(v.tan, this.tan()),
      taeg: rate(v.taeg, this.taeg()),
      instalments:
        v.instalments === null || !Number.isInteger(v.instalments) || v.instalments < 1 || v.instalments > MAX_INSTALMENTS
          ? `Da 1 a ${MAX_INSTALMENTS} rate`
          : '',
      instalment: v.instalment === null || v.instalment <= 0 ? 'Inserisci una rata maggiore di zero' : '',
      firstDue: /^\d{4}-\d{2}-\d{2}$/.test(this.firstDue()) ? '' : 'Scegli la data della prima rata',
    };
  });
  protected readonly errors = computed(() => (this.attempted() ? this.fieldErrors() : NO_ERRORS));

  /** The computed French instalment for the typed terms, so a typo in the contract instalment stands out. */
  protected readonly instalmentHint = computed(() => {
    const v = this.values();
    if (v.principal === null || v.tan === null || v.instalments === null || v.principal <= 0 || v.instalments < 1) return '';
    return `Calcolata: ${formatEuro(frenchInstalment(v.principal, v.tan, Math.round(v.instalments)), { decimals: 2, reveal: true })}`;
  });

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.reset());
    });
  }

  private reset(): void {
    const l = this.loan();
    this.title.set(l?.title ?? '');
    this.lender.set(l?.lender ?? '');
    this.principal.set(l ? formatInputAmount(l.principal) : '');
    this.tan.set(l ? rateText(l.tanPct) : '');
    this.taeg.set(l ? rateText(l.taegPct) : '');
    this.instalments.set(l ? String(l.instalments) : '');
    this.instalment.set(l ? formatInputAmount(l.instalmentAmount) : '');
    this.firstDue.set(l?.firstDueDate ?? '');
    this.error.set('');
    this.attempted.set(false);
  }

  /** Only the fields that changed (`PATCH` keeps the others). */
  private changes(l: LoanDto): LoanUpdate | null {
    this.attempted.set(true);
    if (Object.values(this.fieldErrors()).some(Boolean)) return null;
    const v = this.values();
    const next: Required<LoanUpdate> = {
      title: this.title().trim(),
      lender: this.lender().trim(),
      principal: Math.round(v.principal! * 100) / 100,
      tanPct: v.tan!,
      taegPct: v.taeg!,
      instalments: v.instalments!,
      instalmentAmount: Math.round(v.instalment! * 100) / 100,
      firstDueDate: this.firstDue(),
    };
    const out: LoanUpdate = {};
    for (const key of Object.keys(next) as (keyof LoanUpdate)[]) {
      if (next[key] !== l[key]) (out as Record<string, unknown>)[key] = next[key];
    }
    return out;
  }

  protected async save(): Promise<void> {
    const l = this.loan();
    if (!l || this.busy()) return;
    const changes = this.changes(l);
    if (!changes) return;
    if (Object.keys(changes).length === 0) {
      this.open.set(false);
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const updated = await this.data.updateLoan(l.id, changes);
      this.open.set(false);
      this.saved.emit(updated);
      this.snackbar.show('Prestito aggiornato');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
