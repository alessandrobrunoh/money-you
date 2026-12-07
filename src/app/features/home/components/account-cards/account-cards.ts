import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Account } from '../../../../core/models/finance';
import { formatEuro } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { HomeAccountCard } from '../../data/home.models';
import { maskAmount } from '../mask';

interface AccountCardView {
  id: string;
  name: string;
  initials: string;
  caption: string;
  value: string;
  shape: ShapeName;
  tone: MuTone;
  link: string;
  active: boolean;
}

/**
 * 2.1 "Account Carousel": one card per account; the active one is highlighted (primary container,
 * filled avatar) and keeps its 130px width, the others share the remaining space.
 */
@Component({
  selector: 'mu-account-cards',
  imports: [Avatar, NgTemplateOutlet, RouterLink],
  template: `
    @for (a of cards(); track a.id) {
      @if (a.link) {
        <a class="card" [class.active]="a.active" [routerLink]="a.link"
           [attr.aria-label]="a.name + ', ' + a.value + ', ' + a.caption + (a.active ? ', conto attivo' : '')">
          <ng-container *ngTemplateOutlet="body; context: { $implicit: a }" />
        </a>
      } @else {
        <!-- another account: one tap switches to it -->
        <button type="button" class="card" (click)="switchTo.emit(a.id)"
                [attr.aria-label]="a.name + ', ' + a.value + ', ' + a.caption + ', passa a questo conto'">
          <ng-container *ngTemplateOutlet="body; context: { $implicit: a }" />
        </button>
      }
    }
    <ng-template #body let-a>
      <mu-avatar [initials]="a.initials" [shape]="a.shape" [tone]="a.tone" [filled]="a.active" [size]="40" />
      <span class="text">
        <span class="mu-body-s mu-text-variant">{{ a.name }}</span>
        <span class="value">{{ a.value }}</span>
        <span class="mu-body-s mu-text-variant">{{ a.caption }}</span>
      </span>
    </ng-template>
  `,
  styles: `
    :host {
      display: flex;
      gap: 8px;
      width: 100%;
    }
    .card {
      position: relative;
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 10px;
      padding: 16px;
      border-radius: 24px;
      background: var(--mu-surface-container);
      color: var(--mu-on-surface);
      text-decoration: none;
      text-align: start;
      font: inherit;
      border: 0;
      cursor: pointer;
      overflow: hidden;
      outline: none;
      transition: border-radius var(--mu-dur-short) var(--mu-ease-standard);

      &::after {
        content: '';
        position: absolute;
        inset: 0;
        background: currentColor;
        opacity: 0;
        transition: opacity var(--mu-dur-short) var(--mu-ease-standard);
        pointer-events: none;
      }
      &:hover::after {
        opacity: var(--mu-state-hover);
      }
      &:focus-visible {
        outline: 3px solid var(--mu-primary);
        outline-offset: 2px;
      }
      &:active {
        border-radius: 16px;
        &::after {
          opacity: var(--mu-state-pressed);
        }
      }
      &.active {
        flex: 0 0 130px;
        background: var(--mu-primary-container);
      }
    }
    .text {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
      white-space: nowrap;
    }
    .value {
      font-size: 16px;
      line-height: 1.2;
      font-weight: 700;
      letter-spacing: 0.1px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountCards {
  readonly accounts = input.required<Account[]>();
  readonly layout = input.required<HomeAccountCard[]>();
  readonly activeId = input.required<string>();
  readonly hidden = input(false);
  /** A card without a link was tapped: switch to that account. */
  readonly switchTo = output<string>();

  protected readonly cards = computed<AccountCardView[]>(() =>
    this.layout().flatMap((l) => {
      const a = this.accounts().find((x) => x.id === l.accountId);
      if (!a) return [];
      const active = a.id === this.activeId();
      return [
        {
          id: a.id,
          name: a.name,
          initials: a.initials,
          caption: a.caption,
          value: maskAmount(formatEuro(a.value), this.hidden()),
          shape: l.shape,
          tone: active ? 'primary' : a.tone,
          link: l.link,
          active,
        },
      ];
    }),
  );
}
