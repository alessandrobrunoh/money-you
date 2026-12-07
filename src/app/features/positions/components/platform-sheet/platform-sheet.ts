import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { MU_TONES, MuTone } from '../../../../shared/ui/tone/tone';
import { KIND_LABEL, PLATFORM_COLORS, PLATFORM_KIND_OPTIONS } from '../../data/platforms';
import { PositionsApi } from '../../data/positions-api';
import { PlatformDto, PlatformKindDto } from '../../data/positions.dto';

const NAME_MAX = 60;

/**
 * "Aggiungi piattaforma" / "Modifica piattaforma" sheet: name, type and badge colour of a platform of your own
 * (`POST` / `PATCH /platforms`). Refusals such as a name already in use (409) stay in the sheet. Emits the saved
 * platform, so pickers can select it at once.
 *
 * @example
 * <mu-platform-sheet [(open)]="addOpen" [defaultKind]="'bank'" (saved)="venueId.set($event.id)" />
 */
@Component({
  selector: 'mu-platform-sheet',
  imports: [BottomSheet, Button, RadioCard, RadioGroup, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="platform() ? 'Modifica piattaforma' : 'Aggiungi piattaforma'">
      @if (!platform()) {
        <p class="mu-body-m mu-text-variant text">
          Una banca, un broker o un posto qualsiasi che non trovi nell'elenco: la potrai scegliere per le tue posizioni.
        </p>
      }
      <mu-text-field
        label="Nome"
        strong
        [maxlength]="nameMax"
        placeholder="Es. Banca di paese, Cassetta di sicurezza"
        [error]="nameError()"
        [(value)]="name"
        (valueChange)="error.set(null)"
        (enter)="save()"
      />
      <mu-radio-group label="Tipo" appearance="tiles" [(value)]="kind">
        @for (k of kinds; track k.value) {
          <mu-radio-card [option]="k.value" [icon]="k.icon" [headline]="kindLabel[k.value]" [description]="k.description" />
        }
      </mu-radio-group>
      <span class="mu-title-s" id="platform-color-label">Colore del badge</span>
      <div class="swatches" role="radiogroup" aria-labelledby="platform-color-label">
        @for (c of colors; track c.value) {
          <button
            type="button"
            role="radio"
            class="swatch"
            [style.background]="tones[c.value].strong"
            [class.selected]="c.value === color()"
            [attr.aria-checked]="c.value === color()"
            [attr.aria-label]="c.label"
            (click)="color.set(c.value)"
          ></button>
        }
      </div>
      @if (error(); as message) {
        <p class="mu-body-s error" role="alert">{{ message }}</p>
      }
      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" type="button" [disabled]="!valid() || busy()" (click)="save()">
          {{ busy() ? 'Salvataggio…' : platform() ? 'Salva' : 'Aggiungi' }}
        </button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .text,
    .error {
      margin: 0;
    }
    .error {
      color: var(--mu-error);
    }
    .swatches {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    .swatch {
      width: 40px;
      height: 40px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      cursor: pointer;
      transition: border-radius var(--mu-dur-short) var(--mu-ease-standard);
      &.selected {
        border-radius: 12px;
        box-shadow:
          0 0 0 3px var(--mu-surface-container-low),
          0 0 0 5px var(--mu-on-surface);
      }
      &:focus-visible {
        outline: 3px solid var(--mu-primary);
        outline-offset: 4px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformSheet {
  private readonly api = inject(PositionsApi);
  private readonly snackbar = inject(Snackbar);

  /** Open state (two-way bindable). */
  readonly open = model(false);
  /** Custom platform to edit; `null` adds a new one. */
  readonly platform = input<PlatformDto | null>(null);
  /** Type preselected for a new platform (e.g. `bank` for a current account). */
  readonly defaultKind = input<PlatformKindDto>('bank');
  /** Emitted with the created or updated platform. */
  readonly saved = output<PlatformDto>();

  protected readonly kinds = PLATFORM_KIND_OPTIONS;
  protected readonly kindLabel = KIND_LABEL;
  protected readonly colors = PLATFORM_COLORS;
  protected readonly tones = MU_TONES;
  protected readonly nameMax = NAME_MAX;

  protected readonly name = signal('');
  protected readonly kind = signal<PlatformKindDto>('bank');
  protected readonly color = signal<MuTone>('primary');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Same name as another platform (the server answers 409 anyway; this says it before sending). */
  protected readonly nameError = computed(() => {
    const n = this.name().trim().toLocaleLowerCase('it');
    if (!n) return null;
    const self = this.platform()?.id;
    return this.api.platforms().some((p) => p.id !== self && p.name.toLocaleLowerCase('it') === n)
      ? 'Esiste già una piattaforma con questo nome'
      : null;
  });
  protected readonly valid = computed(() => !!this.name().trim() && !this.nameError());

  constructor() {
    // Fresh form at every opening.
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        const p = this.platform();
        this.name.set(p?.name ?? '');
        this.kind.set(p?.kind ?? this.defaultKind());
        this.color.set(PLATFORM_COLORS.some((c) => c.value === p?.color) ? (p!.color as MuTone) : 'primary');
        this.error.set(null);
        this.busy.set(false);
      });
    });
  }

  protected async save(): Promise<void> {
    if (!this.valid() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const body = { name: this.name(), kind: this.kind(), color: this.color() };
      const p = this.platform();
      const saved = p ? await this.api.updatePlatform(p.id, body) : await this.api.createPlatform(body);
      this.saved.emit(saved);
      this.open.set(false);
      this.snackbar.show(p ? `${saved.name} aggiornata` : `${saved.name} aggiunta alle tue piattaforme`);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
