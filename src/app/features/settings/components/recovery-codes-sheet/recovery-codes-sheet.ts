import { ChangeDetectionStrategy, Component, input, model, signal } from '@angular/core';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { copyText } from '../../data/clipboard';

/**
 * 1.8 recovery codes, shown once right after enabling two-step verification or regenerating them (only their
 * hashes are stored on the server). "Copia tutti" puts them on the clipboard, one per line.
 *
 * @example <mu-recovery-codes-sheet [(open)]="codesOpen" [codes]="codes()" />
 */
@Component({
  selector: 'mu-recovery-codes-sheet',
  imports: [BottomSheet, Button, Callout],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Codici di recupero" (closed)="copied.set(false)">
      <mu-callout tone="warning" icon="warning">
        Salvali ora in un posto sicuro: non li mostreremo più. Ogni codice entra una volta sola se perdi il telefono.
      </mu-callout>
      <ol class="codes" aria-label="Codici di recupero">
        @for (c of codes(); track c) {
          <li><code>{{ c }}</code></li>
        }
      </ol>
      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" icon="content_copy" (click)="copyAll()">
          {{ copied() ? 'Copiati' : 'Copia tutti' }}
        </button>
        <button mu-button size="m" type="button" (click)="open.set(false)">Li ho salvati</button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .codes {
      margin: 0;
      padding: 12px 16px;
      list-style: none;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px 16px;
      border-radius: 16px;
      background: var(--mu-surface-container-highest);
    }
    code {
      font-family: ui-monospace, 'SF Mono', Menlo, monospace;
      font-size: 15px;
      line-height: 24px;
      letter-spacing: 0.5px;
      color: var(--mu-on-surface);
      user-select: all;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecoveryCodesSheet {
  readonly open = model(false);
  readonly codes = input<readonly string[]>([]);

  protected readonly copied = signal(false);

  protected async copyAll(): Promise<void> {
    if (await copyText(this.codes().join('\n'))) this.copied.set(true);
  }
}
