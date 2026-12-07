import { signal } from '@angular/core';

/**
 * "Nascondi importi": one switch that masks every euro amount the format layer prints.
 *
 * The app binds the source once at start-up (`bindAmountMask(household.hideAmounts)` in `App`). From then on
 * `formatEuro`, `splitAmount`, the `euro` pipe and `mu-amount` print `€ ••••` while it is on. Because the flag is
 * read through a signal, every `computed()` and template that formats an amount updates by itself when the user
 * flips the eye icon: features do not need to pass a `hidden` flag around.
 *
 * Percentages, quantities and dates are not masked: they do not reveal how much money there is.
 * Values that fill an input field must stay readable: pass `{ reveal: true }` or use `formatInputAmount`.
 */

/** Bullets that replace a hidden figure. */
export const MASK = '••••';

const source = signal<() => boolean>(() => false);

/** Connects the mask to the app's preference (a signal or any reactive getter). Call once, at start-up. */
export function bindAmountMask(hidden: () => boolean): void {
  source.set(hidden);
}

/** True while amounts are hidden. Reactive: reading it inside `computed()` or a template tracks the preference. */
export function amountsHidden(): boolean {
  return source()();
}

/**
 * Replaces every number in an already formatted string with bullets ("Mancano € 100" → "Mancano € ••••").
 * Use it only for amounts that do not go through `formatEuro` (e.g. server-written sentences).
 */
export function maskAmount(text: string, hidden = amountsHidden()): string {
  return hidden ? text.replace(/[+−-]?\d[\d.,]*/g, MASK) : text;
}
