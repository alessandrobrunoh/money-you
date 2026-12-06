import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { PlatformMark } from '../../data/platforms.mock';

/** Institution logo placeholder: its initial on an expressive shape (3.1, 3.2, 3.3). */
@Component({
  selector: 'mu-platform-avatar',
  imports: [Avatar],
  template: `
    <mu-avatar
      [initials]="mark().initials"
      [shape]="mark().shape"
      [tone]="mark().tone"
      [filled]="!!mark().filled"
      [size]="size()"
      [fontSize]="fontSize()"
      [label]="label()"
    />
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformAvatar {
  readonly mark = input.required<PlatformMark>();
  readonly size = input(40);
  readonly fontSize = input<number | undefined>(undefined);
  /** Accessible name (defaults to the initials). */
  readonly label = input('');
}
