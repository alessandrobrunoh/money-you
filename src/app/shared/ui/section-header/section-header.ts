import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Badge } from '../badge/badge';

/**
 * Title row above a group of content ("<Name> Header" in the mockups): 16px semibold title,
 * optional 12px subtitle, then on the right a count badge, a value or an action link.
 * Padding `8px 4px 0` like the mockups.
 *
 * - `count` → secondary count badge ("3", "3 di 4 ok", "€ 820/mese")
 * - `trailing` → plain 16px semibold value on the right (3.3 "€ 786,40")
 * - `action` → primary 14px semibold link; navigates to `actionLink` or emits `(actionClick)`
 *   ("Dettaglio", "Famiglia € 29.840", "Tutte le esecuzioni")
 * - `[leading]` slot → avatar/icon before the title (3.3 platform groups)
 * - `[trailing]` slot → any element on the right (e.g. a tonal "+ Nuova" button)
 * - `variant="label"` → 12px semibold variant label (8.1 sheet "I MIEI CONTI")
 *
 * @example
 * <mu-section-header title="Allocazione" action="Dettaglio" actionLink="/home/allocazione" />
 * <mu-section-header title="Posizioni in liquidità" count="3" />
 * <mu-section-header title="Costi e tasse della categoria" subtitle="all'anno" />
 * <mu-section-header title="Kraken" trailing="€ 786,40">
 *   <mu-avatar leading initials="K" shape="cookie" tone="tertiary" filled [size]="32" />
 * </mu-section-header>
 * <mu-section-header title="Automazioni"><button mu-button="tonal" trailing icon="add">Nuova</button></mu-section-header>
 * <mu-section-header variant="label" title="I MIEI CONTI" />
 */
@Component({
  selector: 'mu-section-header',
  imports: [RouterLink, Badge],
  template: `
    <ng-content select="[leading]" />
    <div class="text">
      <h2 class="title" [attr.aria-level]="level()">{{ title() }}</h2>
      @if (subtitle()) {
        <p class="subtitle">{{ subtitle() }}</p>
      }
    </div>
    @if (count() !== undefined && count() !== '') {
      <mu-badge variant="count">{{ count() }}</mu-badge>
    }
    @if (trailing()) {
      <span class="trailing">{{ trailing() }}</span>
    }
    @if (action()) {
      @if (actionLink()) {
        <a class="action" [routerLink]="actionLink()">{{ action() }}</a>
      } @else {
        <button type="button" class="action" (click)="actionClick.emit()">{{ action() }}</button>
      }
    }
    <ng-content select="[trailing]" />
  `,
  styleUrl: './section-header.scss',
  host: {
    '[class.label]': 'variant() === "label"',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SectionHeader {
  /** Section title. */
  readonly title = input.required<string>();
  /** Small line under the title. */
  readonly subtitle = input('');
  /** Count badge content. */
  readonly count = input<string | number | undefined>(undefined);
  /** Plain value shown on the right. */
  readonly trailing = input('');
  /** Action link text. */
  readonly action = input('');
  /** Router link for the action (otherwise `(actionClick)` is emitted). */
  readonly actionLink = input<string | readonly unknown[] | undefined>(undefined);
  /** `title` (default) or `label` (small uppercase-style group label). */
  readonly variant = input<'title' | 'label'>('title');
  /** ARIA heading level. Default 2. */
  readonly level = input(2);

  /** Emitted when the action is clicked and no `actionLink` is set. */
  readonly actionClick = output<void>();
}
