import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ProgressBar } from '../../charts/progress-bar/progress-bar';
import { injectWizardFlow } from './wizard';

/**
 * "Passo N di M" above a wizard step: a 14px primary label and a wavy progress bar (3.6, 4.2, 8.3).
 *
 * Show it only inside a real wizard, where every step before this one was actually shown. With `flow` set, the
 * indicator renders only when the screen was reached with `wizardState(flow)` (see `wizard.ts`); the same screen
 * opened directly (a FAB, a list row, a deep link) shows nothing. Without `flow` it always renders — use that only
 * for screens that exist solely as a wizard step (onboarding, "Nuovo conto").
 *
 * @example
 * <mu-step-indicator flow="plan" [step]="1" [total]="2" label="cosa compri ogni mese" />
 * <mu-step-indicator [step]="1" [total]="2" />
 */
@Component({
  selector: 'mu-step-indicator',
  imports: [ProgressBar],
  template: `
    @if (visible()) {
      <span class="mu-label-m mu-text-primary">{{ text() }}{{ label() ? ' · ' + label() : '' }}</span>
      <mu-progress-bar [value]="(step() / total()) * 100" wavy ariaLabel="Avanzamento" [valueText]="text()" />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    :host(.hidden) {
      display: none;
    }
  `,
  host: { '[class.hidden]': '!visible()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StepIndicator {
  /** 1-based step of this screen. */
  readonly step = input.required<number>();
  /** Steps in the wizard. */
  readonly total = input.required<number>();
  /** What this step is about, after the count ("Passo 1 di 2 · cosa compri ogni mese"). */
  readonly label = input('');
  /** Wizard id: render only when the screen was reached with `wizardState(flow)`. Omit for wizard-only screens. */
  readonly flow = input<string>();

  /** Read once, when the screen is created: the wizard state belongs to the navigation that opened it. */
  private readonly arrivedFrom = injectWizardFlow();

  protected readonly visible = computed(() => !this.flow() || this.flow() === this.arrivedFrom);
  protected readonly text = computed(() => `Passo ${this.step()} di ${this.total()}`);
}
