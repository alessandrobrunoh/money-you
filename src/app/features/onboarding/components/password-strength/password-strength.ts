import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ProgressBar } from '../../../../shared/charts';
import { passwordStrength } from '../../data/onboarding-password';

/**
 * 1.4 wavy password-strength meter with its label ("Debole" … "Forte"), following what is typed. Shared by
 * login, registration and password reset.
 *
 * @example <mu-password-strength [password]="password()" />
 */
@Component({
  selector: 'mu-password-strength',
  imports: [ProgressBar],
  template: `
    <mu-progress-bar
      class="meter"
      wavy
      [value]="strength().value"
      [color]="strength().color"
      ariaLabel="Robustezza della password"
      [valueText]="strength().label || 'Nessuna password'"
    />
    <span class="label" aria-live="polite">{{ strength().label }}</span>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 0 4px;
      min-height: 20px;
    }
    .meter {
      flex: 0 1 260px;
      min-width: 0;
    }
    .label {
      font-size: 14px;
      line-height: 20px;
      font-weight: 600;
      letter-spacing: 0.1px;
      white-space: nowrap;
      color: var(--strength-color);
      transition: color var(--mu-dur-short) linear;
    }
  `,
  host: { '[style.--strength-color]': 'strength().color' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PasswordStrengthMeter {
  readonly password = input('');

  protected readonly strength = computed(() => passwordStrength(this.password()));
}
