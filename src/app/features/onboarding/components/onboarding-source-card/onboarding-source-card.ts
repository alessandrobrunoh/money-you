import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Media } from '../../../../shared/ui/media/media';
import type { DataSource } from '../../data/onboarding-sources.mock';

/**
 * 1.3 platform card: avatar · name/kind · "Collega" (filled) or "Importa" (tonal), then a white
 * note. Once linked the button turns into a success badge ("Collegato" / "Importato").
 *
 * @example <mu-onboarding-source-card [source]="s" [linked]="isLinked(s.id)" (link)="toggle(s.id)" />
 */
@Component({
  selector: 'mu-onboarding-source-card',
  imports: [Avatar, Badge, Button, Callout, Card, Media],
  template: `
    <mu-card [gap]="14">
      <mu-media [title]="source().name" titleSize="m" [gap]="12">
        <span class="kind">{{ source().kind }}</span>
        <mu-avatar
          leading
          [initials]="source().initials"
          [label]="source().name"
          [shape]="source().shape"
          [tone]="source().tone"
          [filled]="source().filled"
          [size]="48"
          [fontSize]="16"
        />
        @if (linked()) {
          <button trailing type="button" class="linked" [attr.aria-label]="linkedLabel() + ': ' + source().name + '. Annulla'" (click)="link.emit()">
            <mu-badge tone="success" icon="check_circle" [radius]="20">{{ linkedLabel() }}</mu-badge>
          </button>
        } @else if (source().method === 'connect') {
          <button trailing mu-button icon="link" type="button" [attr.aria-label]="'Collega ' + source().name" (click)="link.emit()">
            Collega
          </button>
        } @else {
          <button trailing mu-button="tonal" icon="upload_file" type="button" [attr.aria-label]="'Importa da ' + source().name" (click)="link.emit()">
            Importa
          </button>
        }
      </mu-media>
      @if (source().note) {
        <mu-callout tone="lowest" size="s" [icon]="source().noteIcon">{{ source().note }}</mu-callout>
      }
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
    /* like the mockup, a long kind is clipped under the button instead of wrapping */
    .kind {
      font-size: 12px;
      line-height: 16px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface-variant);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .linked {
      appearance: none;
      border: 0;
      padding: 0;
      background: none;
      cursor: pointer;
      border-radius: 20px;
      flex-shrink: 0;

      &:focus-visible {
        outline: 2px solid var(--mu-primary);
        outline-offset: 2px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OnboardingSourceCard {
  readonly source = input.required<DataSource>();
  readonly linked = input(false);
  /** User pressed Collega / Importa (or the linked badge, to undo). */
  readonly link = output<void>();

  protected readonly linkedLabel = computed(() => (this.source().method === 'import' ? 'Importato' : 'Collegato'));
}
