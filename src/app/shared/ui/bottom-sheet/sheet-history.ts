import { DOCUMENT, Injectable, inject } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';

/** History state key of the entry an open sheet pushes. */
const KEY = 'muSheet';

interface OpenSheet {
  token: number;
  /** Close the sheet without touching history (its entry was already popped). */
  closeFromHistory: () => void;
}

/**
 * Lets the browser / Android back button close bottom sheets instead of leaving the page.
 *
 * Opening a sheet pushes a same-URL history entry (`{ ...state, muSheet: token }`; the router ignores same-URL
 * entries). Back pops it and closes the sheet. Closing the sheet any other way (scrim, Escape, drag, a button) goes
 * back over its own entry, so history stays as it was. If the page navigates while a sheet is open, the sheet's entry
 * is left behind under the new page; reaching it later with back/forward skips over it.
 */
@Injectable({ providedIn: 'root' })
export class SheetHistory {
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly open: OpenSheet[] = [];
  private last = 0;
  /** Pops we caused ourselves (closing a sheet from the page), resolved in order. */
  private readonly ownPops: (() => void)[] = [];
  /** Position of the current entry: the router's navigation id, then our token, for back/forward direction. */
  private position = this.positionOf(this.view?.history.state);

  constructor() {
    this.view?.addEventListener('popstate', (e) => this.onPop(e.state));
    // A navigation started from the page (a link in the sheet, or code that closes the sheet and navigates) owns
    // history from now on: closing those sheets must not step back, or it would undo the navigation.
    inject(Router)
      .events.pipe(filter((e): e is NavigationStart => e instanceof NavigationStart && e.navigationTrigger !== 'popstate'))
      .subscribe(() => this.open.splice(0));
  }

  /** Pushes the entry of a sheet that just opened. Returns its token. */
  push(closeFromHistory: () => void): number {
    const history = this.view?.history;
    if (!history) return 0;
    const token = (this.last = Math.max(Date.now(), this.last + 1));
    history.pushState({ ...(history.state ?? {}), [KEY]: token }, '');
    this.open.push({ token, closeFromHistory });
    this.position = this.positionOf(history.state);
    return token;
  }

  /**
   * The sheet closed from the page (scrim, Escape, drag, a button): go back over its entry if it is still the
   * current one. Resolves once history has settled, so a navigation that follows the close can't race the back.
   */
  release(token: number): Promise<void> {
    const i = this.open.findIndex((s) => s.token === token);
    if (i === -1) return Promise.resolve();
    this.open.splice(i, 1);
    const history = this.view?.history;
    if (!history || history.state?.[KEY] !== token) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      this.ownPops.push(finish);
      history.back();
      // Safety net: some embedded browsers never fire popstate for a same-document back.
      setTimeout(() => {
        const at = this.ownPops.indexOf(finish);
        if (at !== -1) this.ownPops.splice(at, 1);
        finish();
      }, 500);
    });
  }

  /** The sheet went away with its page (navigation): leave its entry, it is skipped when reached later. */
  forget(token: number): void {
    const i = this.open.findIndex((s) => s.token === token);
    if (i !== -1) this.open.splice(i, 1);
  }

  private onPop(state: unknown): void {
    const token = this.tokenOf(state);
    const from = this.position;
    this.position = this.positionOf(state);
    const own = this.ownPops.shift();
    if (own) {
      // The router reacts to popstate in a later task; settle after it, so a navigation started in `(closed)`
      // comes last and wins.
      setTimeout(own);
      return;
    }
    // Back over sheet entries: close every sheet opened after the entry we landed on.
    const popped = this.open.filter((s) => s.token > token);
    if (popped.length) {
      for (const s of popped) {
        this.open.splice(this.open.indexOf(s), 1);
        s.closeFromHistory();
      }
      return;
    }
    // Landed on the entry of a sheet that is no longer open (the page navigated while it was): skip it.
    if (token && !this.open.some((s) => s.token === token)) {
      const backwards = this.compare(this.position, from) < 0;
      if (backwards) this.view?.history.back();
      else this.view?.history.forward();
    }
  }

  private tokenOf(state: unknown): number {
    const v = (state as Record<string, unknown> | null)?.[KEY];
    return typeof v === 'number' ? v : 0;
  }

  private positionOf(state: unknown): [number, number] {
    const nav = (state as Record<string, unknown> | null)?.['navigationId'];
    return [typeof nav === 'number' ? nav : 0, this.tokenOf(state)];
  }

  private compare(a: [number, number], b: [number, number]): number {
    return a[0] - b[0] || a[1] - b[1];
  }
}
