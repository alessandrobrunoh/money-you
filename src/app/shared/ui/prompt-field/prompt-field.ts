import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  booleanAttribute,
  computed,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { IconButton } from '../icon-button/icon-button';

/**
 * Filled prompt / chat input on surface-container-high.
 *
 * - `layout="box"` (7.11 "Descrivila a parole"): 28px-corner box with an auto-growing
 *   textarea and a tools row (tonal mic 36px, primary send 40px). Ctrl/⌘+Enter sends.
 * - `layout="bar"` (7.2 chat composer): 56px pill with +, input, mic and a 44px send button.
 *   Enter sends.
 *
 * The send button is disabled while the text is blank; after `send` the text is cleared
 * (unless `keepOnSend`). Extra tools can be projected (box: left of the spacer).
 *
 * @example
 * <mu-prompt-field layout="box" label="Descrivi l'automazione" [(value)]="prompt" (send)="parse($event)" />
 * <mu-prompt-field layout="bar" placeholder="Chiedi all'agente…" (send)="ask($event)" (attach)="pick()" />
 */
@Component({
  selector: 'mu-prompt-field',
  imports: [IconButton],
  template: `
    @if (layout() === 'box') {
      <textarea
        #control
        class="control"
        [rows]="rows()"
        [style.min-height.px]="rows() * 23"
        [value]="value()"
        [attr.placeholder]="placeholder() ?? null"
        [attr.aria-label]="label() ?? placeholder() ?? 'Messaggio'"
        [disabled]="disabled()"
        (input)="value.set($any($event.target).value)"
        (keydown.control.enter)="submit()"
        (keydown.meta.enter)="submit()"
      ></textarea>
      <div class="tools">
        @if (showVoice()) {
          <button type="button" mu-icon-button="tonal" icon="mic" [size]="36" label="Detta" [disabled]="disabled()" (click)="voice.emit()"></button>
        }
        <ng-content />
        <span class="spacer"></span>
        <button type="button" mu-icon-button="filled" icon="arrow_upward" [size]="40" label="Invia" [disabled]="!canSend()" (click)="submit()"></button>
      </div>
    } @else {
      @if (showAttach()) {
        <button type="button" mu-icon-button icon="add" [size]="44" label="Allega" [disabled]="disabled()" (click)="attach.emit()"></button>
      }
      <input
        #control
        class="control"
        type="text"
        enterkeyhint="send"
        [value]="value()"
        [attr.placeholder]="placeholder() ?? null"
        [attr.aria-label]="label() ?? placeholder() ?? 'Messaggio'"
        [disabled]="disabled()"
        (input)="value.set($any($event.target).value)"
        (keydown.enter)="submit()"
      />
      <ng-content />
      @if (showVoice()) {
        <button type="button" mu-icon-button icon="mic" [size]="44" label="Detta" [disabled]="disabled()" (click)="voice.emit()"></button>
      }
      <button type="button" mu-icon-button="filled" icon="arrow_upward" [size]="44" label="Invia" [disabled]="!canSend()" (click)="submit()"></button>
    }
  `,
  styleUrl: './prompt-field.scss',
  host: {
    '[class]': '"mu-prompt--" + layout()',
    '(click)': 'focusFromHost($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PromptField {
  /** Text (two-way bindable). */
  readonly value = model('');
  readonly layout = input<'box' | 'bar'>('box');
  readonly placeholder = input<string>();
  /** Accessible name (defaults to the placeholder). */
  readonly label = input<string>();
  /** Minimum rows of the box layout. */
  readonly rows = input(2);
  /** Show the mic button. */
  readonly showVoice = input(true, { transform: booleanAttribute });
  /** Bar layout: show the + (attach) button. */
  readonly showAttach = input(true, { transform: booleanAttribute });
  /** Keep the text after sending. */
  readonly keepOnSend = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });

  /** Emits the trimmed text. */
  readonly send = output<string>();
  /** Mic pressed. */
  readonly voice = output<void>();
  /** + pressed (bar layout). */
  readonly attach = output<void>();

  protected readonly canSend = computed(() => !this.disabled() && this.value().trim().length > 0);
  private readonly control = viewChild<ElementRef<HTMLInputElement | HTMLTextAreaElement>>('control');

  /** Moves focus into the text area. */
  focus(): void {
    this.control()?.nativeElement.focus();
  }

  protected submit(): void {
    if (!this.canSend()) return;
    this.send.emit(this.value().trim());
    if (!this.keepOnSend()) this.value.set('');
  }

  protected focusFromHost(e: MouseEvent): void {
    if (!(e.target as HTMLElement).closest('button')) this.focus();
  }
}
