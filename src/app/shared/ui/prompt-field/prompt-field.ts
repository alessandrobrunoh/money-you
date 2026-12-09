import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  booleanAttribute,
  computed,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { IconButton } from '../icon-button/icon-button';

/** Lines the chat composer grows to before it scrolls. */
const BAR_MAX_LINES = 6;
/** Lines the box grows to before it scrolls. */
const BOX_MAX_LINES = 8;

/**
 * Touch-first devices (phones, tablets without a keyboard): there Enter inserts a new line and the send button
 * sends, as in messaging apps; with a mouse and keyboard Enter sends and Shift+Enter starts a new line.
 */
function touchFirst(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(hover: none) and (pointer: coarse)').matches;
}

/**
 * Filled prompt / chat input on surface-container-high.
 *
 * - `layout="box"` (7.11 "Descrivila a parole"): 28px-corner box with an auto-growing
 *   textarea and a tools row (tonal mic 36px, primary send 40px). Ctrl/⌘+Enter sends.
 * - `layout="bar"` (7.2 chat composer): pill with +, a textarea that grows up to 6 lines (then scrolls),
 *   mic and a 44px send button. On desktop Enter sends and Shift+Enter adds a line; on touch devices Enter adds a
 *   line and the send button sends.
 *
 * The send button is disabled while the text is blank or `busy` (it then shows a progress indicator); `disabled`
 * locks the whole field. After `send` the text is cleared (unless `keepOnSend`). Extra tools can be projected
 * (box: left of the spacer).
 *
 * @example
 * <mu-prompt-field layout="box" label="Descrivi l'automazione" [(value)]="prompt" (send)="parse($event)" />
 * <mu-prompt-field layout="bar" placeholder="Chiedi all'agente…" [busy]="waiting()" (send)="ask($event)" />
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
        (input)="onInput($event)"
        (keydown.control.enter)="submit()"
        (keydown.meta.enter)="submit()"
      ></textarea>
      <div class="tools">
        @if (showVoice()) {
          <button type="button" mu-icon-button="tonal" icon="mic" [size]="36" label="Detta" [disabled]="disabled()" (click)="voice.emit()"></button>
        }
        <ng-content />
        <span class="spacer"></span>
        @if (busy()) {
          <span class="sending sending--40" role="status" aria-label="Invio in corso"></span>
        } @else {
          <button type="button" mu-icon-button="filled" icon="arrow_upward" [size]="40" label="Invia" [disabled]="!canSend()" (click)="submit()"></button>
        }
      </div>
    } @else {
      @if (showAttach()) {
        <button type="button" mu-icon-button icon="add" [size]="44" label="Allega" [disabled]="disabled()" (click)="attach.emit()"></button>
      }
      <textarea
        #control
        class="control"
        rows="1"
        [attr.enterkeyhint]="touch ? 'enter' : 'send'"
        [value]="value()"
        [attr.placeholder]="placeholder() ?? null"
        [attr.aria-label]="label() ?? placeholder() ?? 'Messaggio'"
        [attr.aria-keyshortcuts]="touch ? null : 'Enter'"
        [disabled]="disabled()"
        (input)="onInput($event)"
        (keydown.enter)="onEnter($event)"
      ></textarea>
      <ng-content />
      @if (showVoice()) {
        <button type="button" mu-icon-button icon="mic" [size]="44" label="Detta" [disabled]="disabled()" (click)="voice.emit()"></button>
      }
      @if (busy()) {
        <span class="sending sending--44" role="status" aria-label="Invio in corso"></span>
      } @else {
        <button type="button" mu-icon-button="filled" icon="arrow_upward" [size]="44" label="Invia" [disabled]="!canSend()" (click)="submit()"></button>
      }
    }
  `,
  styleUrl: './prompt-field.scss',
  host: {
    '[class]': '"mu-prompt--" + layout()',
    '[class.mu-prompt--disabled]': 'disabled()',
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
  /** Locks the whole field. */
  readonly disabled = input(false, { transform: booleanAttribute });
  /** A message is on its way: typing stays possible, sending waits (the button shows progress). */
  readonly busy = input(false, { transform: booleanAttribute });

  /** Emits the trimmed text. */
  readonly send = output<string>();
  /** Mic pressed. */
  readonly voice = output<void>();
  /** + pressed (bar layout). */
  readonly attach = output<void>();

  /** Read once: Enter's meaning doesn't change while the page is open. */
  protected readonly touch = touchFirst();
  protected readonly canSend = computed(() => !this.disabled() && !this.busy() && this.value().trim().length > 0);
  private readonly control = viewChild<ElementRef<HTMLInputElement | HTMLTextAreaElement>>('control');

  constructor() {
    // Grow with the text (also when it is set from outside, e.g. a prefilled question or the clear after send).
    afterRenderEffect(() => {
      this.value();
      const el = this.control()?.nativeElement;
      if (el instanceof HTMLTextAreaElement) this.fit(el);
    });
  }

  /** Moves focus into the text area. */
  focus(): void {
    this.control()?.nativeElement.focus();
  }

  protected onInput(e: Event): void {
    const el = e.target as HTMLTextAreaElement;
    this.value.set(el.value);
    this.fit(el);
  }

  /** Bar layout: Enter sends on desktop (Shift+Enter = new line); on touch devices it is a plain new line. */
  protected onEnter(e: Event): void {
    const k = e as KeyboardEvent;
    if (this.touch || k.shiftKey || k.isComposing) return;
    e.preventDefault();
    this.submit();
  }

  protected submit(): void {
    if (!this.canSend()) return;
    this.send.emit(this.value().trim());
    if (!this.keepOnSend()) this.value.set('');
  }

  protected focusFromHost(e: MouseEvent): void {
    if (!(e.target as HTMLElement).closest('button')) this.focus();
  }

  /** Height = content, up to the layout's line limit; beyond it the textarea scrolls. */
  private fit(el: HTMLTextAreaElement): void {
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight) || 20;
    const max = line * (this.layout() === 'bar' ? BAR_MAX_LINES : BOX_MAX_LINES);
    const min = this.layout() === 'bar' ? line : this.rows() * 23;
    el.style.height = 'auto';
    const h = Math.min(Math.max(el.scrollHeight, min), max);
    el.style.height = `${h}px`;
    el.style.overflowY = el.scrollHeight > max + 1 ? 'auto' : 'hidden';
  }
}
