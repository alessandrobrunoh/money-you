import { ChangeDetectionStrategy, Component, inject, model } from '@angular/core';
import { Router } from '@angular/router';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { wizardState } from '../../../../shared/ui/step-indicator/wizard';
import { MuTone } from '../../../../shared/ui/tone/tone';

interface AddChoice {
  id: string;
  headline: string;
  supporting: string;
  icon: string;
  shape: ShapeName;
  tone: MuTone;
  url: string;
  queryParams?: Record<string, string>;
  /** Navigation state: the search opens the "new position" wizard. */
  state?: Record<string, string>;
}

const ADD: AddChoice[] = [
  {
    id: 'security',
    headline: 'Un investimento',
    supporting: 'ETF, azione, obbligazione o crypto: lo cerchi nel catalogo',
    icon: 'search',
    shape: 'cookie',
    tone: 'primary',
    url: '/positions/search',
    state: wizardState('position'),
  },
  {
    id: 'cash',
    headline: 'Un conto o un deposito',
    supporting: 'Conto corrente, conto deposito, contanti',
    icon: 'account_balance',
    shape: 'square',
    tone: 'secondary',
    url: '/positions/new',
    queryParams: { kind: 'cash' },
  },
  {
    id: 'manual',
    headline: 'Un altro bene',
    supporting: 'Casa, auto, oro, collezioni: ne aggiorni tu il valore',
    icon: 'home',
    shape: 'flower',
    tone: 'tertiary',
    url: '/positions/new',
    queryParams: { kind: 'manual' },
  },
];

const IMPORT: AddChoice[] = [
  {
    id: 'connect',
    headline: 'Collega una piattaforma',
    supporting: 'Banca, broker o exchange: scegli tu come (sola lettura, CSV o a mano)',
    icon: 'link',
    shape: 'gem',
    tone: 'primary',
    url: '/connections/new',
  },
  {
    id: 'import',
    headline: 'Importa da CSV o screenshot',
    supporting: "Carichi l'export del broker, controlli le righe e confermi",
    icon: 'upload_file',
    shape: 'circle',
    tone: 'secondary',
    url: '/positions/import',
  },
];

/**
 * "Cosa vuoi aggiungere?": the chooser behind every "Aggiungi" (Home and Posizioni FABs). Each kind of position starts
 * at its own first step instead of the last step of a cash form: an investment from the catalogue search, a bank
 * account or deposit, another asset, a platform connection or an import.
 *
 * @example
 * <button mu-fab icon="add" label="Aggiungi" (click)="addOpen.set(true)"></button>
 * <mu-add-sheet [(open)]="addOpen" />
 */
@Component({
  selector: 'mu-add-sheet',
  imports: [BottomSheet, List, ListIcon, ListItem, SectionHeader],
  template: `
    <mu-bottom-sheet [(open)]="open" title="Cosa vuoi aggiungere?" (closed)="onClosed()">
      <mu-list surface="lowest">
        @for (c of add; track c.id) {
          <button mu-list-item type="button" [headline]="c.headline" [supporting]="c.supporting" chevron (click)="go(c)">
            <mu-list-icon leading [icon]="c.icon" [shape]="c.shape" [tone]="c.tone" />
          </button>
        }
      </mu-list>
      <mu-section-header variant="label" title="OPPURE IMPORTA" />
      <mu-list surface="lowest">
        @for (c of imports; track c.id) {
          <button mu-list-item type="button" [headline]="c.headline" [supporting]="c.supporting" chevron (click)="go(c)">
            <mu-list-icon leading [icon]="c.icon" [shape]="c.shape" [tone]="c.tone" />
          </button>
        }
      </mu-list>
    </mu-bottom-sheet>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddSheet {
  private readonly router = inject(Router);

  readonly open = model(false);

  protected readonly add = ADD;
  protected readonly imports = IMPORT;
  private next: AddChoice | null = null;

  protected go(choice: AddChoice): void {
    this.next = choice;
    this.open.set(false);
  }

  /** Navigate once the sheet has closed and its history entry is gone. */
  protected onClosed(): void {
    const c = this.next;
    this.next = null;
    if (c) void this.router.navigate([c.url], { queryParams: c.queryParams, state: c.state });
  }
}
