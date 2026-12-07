import { inject } from '@angular/core';
import { Router } from '@angular/router';

/** History-state key that marks a screen as opened from inside a wizard. */
export const WIZARD_STATE_KEY = 'muWizard';

/**
 * Router state that says "this navigation is a step of the `flow` wizard". Pass it on every link or navigate()
 * that moves *inside* the wizard; links from elsewhere (a list row, a deep link, a reload of a stale URL) don't
 * carry it, so the same screen then opens as a plain page without "Passo N di M".
 *
 * @example
 * <a mu-fab routerLink="/plans/new" [state]="wizard">…</a>        // wizard = wizardState('plan')
 * this.router.navigate(['/plans/approve'], { queryParams: { id }, state: wizardState('plan') });
 */
export function wizardState(flow: string): Record<string, string> {
  return { [WIZARD_STATE_KEY]: flow };
}

/**
 * True when the screen being created was reached through the `flow` wizard. Call in an injection context (a field
 * initialiser of the page). Reads the state of the navigation in progress, or `history.state` once it has settled
 * (Angular keeps the state in the history entry, so back / forward and reload keep the answer).
 *
 * @example
 * protected readonly inWizard = injectInWizard('plan');
 * <mu-top-app-bar [eyebrow]="inWizard ? 'PASSO 2 DI 2' : ''" … />
 */
export function injectInWizard(flow: string): boolean {
  return injectWizardFlow() === flow;
}

/** The wizard the screen being created was reached through (`wizardState(flow)`), or null. Injection context. */
export function injectWizardFlow(): string | null {
  const nav = inject(Router).currentNavigation();
  const state = (nav ? nav.extras.state : globalThis.history?.state) as Record<string, unknown> | null | undefined;
  const flow = state?.[WIZARD_STATE_KEY];
  return typeof flow === 'string' ? flow : null;
}
