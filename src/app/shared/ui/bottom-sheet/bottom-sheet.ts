import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { SheetHistory } from './sheet-history';

/**
 * Modal M3 bottom sheet (8.1 "Cambia conto"): scrim, 28px top corners, drag handle, optional
 * 24px title, scrollable body and an optional action row at the bottom.
 *
 * Built on the native `<dialog>` (focus trap, Escape, top layer). Open state is a two-way
 * `open` model; the sheet closes on scrim click, Escape, the browser / Android back button,
 * dragging the handle down, or when you set `open` to false. `(closed)` fires after every close,
 * once history has settled: navigate from `(closed)` rather than right after `open.set(false)`.
 *
 * Back button: opening pushes a same-URL history entry (see `SheetHistory`), so back closes the
 * sheet instead of leaving the page.
 *
 * Body layout: flex column with 14px gap (same as the mockup), so section labels, lists and cards
 * can be dropped in directly.
 *
 * @example
 * sheetOpen = signal(false);
 *
 * <button mu-button (click)="sheetOpen.set(true)">Cambia conto</button>
 * <mu-bottom-sheet [(open)]="sheetOpen" title="Cambia conto">
 *   <mu-section-header variant="label" title="I MIEI CONTI" />
 *   <mu-list surface="lowest">…</mu-list>
 *   <ng-container actions>
 *     <button mu-button="outlined" icon="settings">Gestisci</button>
 *     <button mu-button (click)="sheetOpen.set(false)">Cambia conto</button>
 *   </ng-container>
 * </mu-bottom-sheet>
 */
@Component({
  selector: 'mu-bottom-sheet',
  template: `
    <dialog
      #dialog
      class="sheet"
      [class.dragging]="dragging()"
      [style.--_drag.px]="dragY()"
      [attr.aria-label]="title() || ariaLabel() || null"
      (close)="onNativeClose()"
      (click)="onDialogClick($event)"
    >
      <div class="surface">
        <div
          class="handle-row"
          role="button"
          tabindex="-1"
          aria-label="Trascina per chiudere"
          (pointerdown)="onDragStart($event)"
        >
          <span class="handle"></span>
        </div>
        @if (title()) {
          <h2 class="title">{{ title() }}</h2>
        }
        <div class="body"><ng-content /></div>
        <div class="actions"><ng-content select="[actions]" /></div>
      </div>
    </dialog>
  `,
  styleUrl: './bottom-sheet.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BottomSheet {
  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** Open state (two-way bindable). */
  readonly open = model(false);
  /** Sheet title (24px semibold). Also used as accessible name. */
  readonly title = input('');
  /** Accessible name when there is no visible title. */
  readonly ariaLabel = input('');
  /** Emitted after the sheet closes (any reason). */
  readonly closed = output<void>();

  protected readonly dragY = signal(0);
  protected readonly dragging = signal(false);

  private readonly history = inject(SheetHistory);
  /** Token of this sheet's history entry while it is open (0 = none). */
  private historyToken = 0;
  /** The current close comes from the back button: the entry is already gone. */
  private closingFromHistory = false;

  constructor() {
    effect(() => {
      const el = this.dialog().nativeElement;
      const root = this.document.documentElement;
      if (this.open() && !el.open) {
        el.showModal();
        root.style.overflow = 'hidden';
        this.historyToken = this.history.push(() => {
          this.closingFromHistory = true;
          this.open.set(false);
        });
      } else if (!this.open() && el.open) {
        el.close();
      }
    });
    // Release the scroll lock if the sheet is destroyed while open (e.g. navigating away).
    inject(DestroyRef).onDestroy(() => {
      this.document.documentElement.style.overflow = '';
      if (this.historyToken) this.history.forget(this.historyToken);
    });
  }

  /** Close the sheet programmatically. */
  close(): void {
    this.open.set(false);
  }

  protected onNativeClose(): void {
    this.document.documentElement.style.overflow = '';
    this.dragY.set(0);
    if (this.open()) this.open.set(false);
    const token = this.historyToken;
    this.historyToken = 0;
    if (this.closingFromHistory || !token) {
      this.closingFromHistory = false;
      this.closed.emit();
      return;
    }
    // Closed from the page: step back over the sheet's history entry first, so a navigation started in `(closed)`
    // can't be undone by that back.
    void this.history.release(token).then(() => this.closed.emit());
  }

  /** Clicks on the dialog element itself (outside `.surface`) are clicks on the scrim. */
  protected onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.close();
  }

  protected onDragStart(start: PointerEvent): void {
    // No text selection or native drag while the handle is pulled with a mouse.
    start.preventDefault();
    const startY = start.clientY;
    const view = this.document.defaultView!;
    this.dragging.set(true);
    const move = (e: PointerEvent) => this.dragY.set(Math.max(0, e.clientY - startY));
    const end = () => {
      view.removeEventListener('pointermove', move);
      view.removeEventListener('pointerup', end);
      view.removeEventListener('pointercancel', end);
      this.dragging.set(false);
      if (this.dragY() > 96) this.close();
      else this.dragY.set(0);
    };
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', end);
    view.addEventListener('pointercancel', end);
  }
}
