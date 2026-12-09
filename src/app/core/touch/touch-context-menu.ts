import { DOCUMENT, EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';

/** Where the browser menu stays available: text people type or need to copy. */
const KEEP_MENU = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .mu-selectable';

/**
 * Native-feeling long press: on touch, holding a card, link, button or image must not open the browser menu
 * ("Copia indirizzo link", "Scarica link", "Apri in nuova scheda"…) nor start a drag preview of the link or image.
 * `-webkit-touch-callout: none` in styles.scss only covers iOS; Android Chrome needs the `contextmenu` event cancelled.
 *
 * - `contextmenu` from a touch / pen press (or on a device without hover) is cancelled, unless it comes from a form
 *   field, an editable element or `.mu-selectable` text, where people need the copy / paste menu.
 *   A mouse right-click on desktop keeps the browser menu (open a link in a new tab still works).
 * - `dragstart` on links and images is cancelled (unless the element opts in with `draggable="true"`).
 */
export function provideTouchContextMenuGuard(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const doc = inject(DOCUMENT);
    const view = doc.defaultView;
    if (!view) return;
    const noHover = view.matchMedia?.('(hover: none)');
    let lastPointer = '';

    doc.addEventListener('pointerdown', (e) => (lastPointer = e.pointerType), { capture: true, passive: true });
    doc.addEventListener(
      'contextmenu',
      (e) => {
        const type = (e as PointerEvent).pointerType || lastPointer;
        const touch = type === 'touch' || type === 'pen' || (!type && !!noHover?.matches);
        if (!touch || (e.target instanceof Element && e.target.closest(KEEP_MENU))) return;
        e.preventDefault();
      },
      { capture: true },
    );
    doc.addEventListener(
      'dragstart',
      (e) => {
        const el = e.target instanceof Element ? e.target.closest('a, img') : null;
        if (el && el.getAttribute('draggable') !== 'true') e.preventDefault();
      },
      { capture: true },
    );
  });
}
