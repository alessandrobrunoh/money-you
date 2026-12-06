import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Card } from '../../../../shared/ui/card/card';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Media } from '../../../../shared/ui/media/media';
import { ProtectionLevel } from '../../data/security-settings-store';

/**
 * 1.8 "Status Card": 64px filled cookie with a shield, protection level (22px bold) and the active
 * protections. Tone follows the level (success / warning / error).
 *
 * @example
 * <mu-protection-status-card [level]="settings.protection()" />
 */
@Component({
  selector: 'mu-protection-status-card',
  imports: [Card, Media, ListIcon],
  template: `
    <mu-card [tone]="level().tone" [radius]="32" [padding]="20" role="status" aria-live="polite">
      <mu-media [title]="level().title" [subtitle]="level().summary" titleSize="l" [gap]="16">
        <mu-list-icon leading [icon]="icon()" shape="cookie" [tone]="level().tone" filled [size]="64" [iconSize]="30" />
      </mu-media>
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProtectionStatusCard {
  readonly level = input.required<ProtectionLevel>();

  protected readonly icon = computed(() => (this.level().tone === 'success' ? 'shield_lock' : 'gpp_maybe'));
}
