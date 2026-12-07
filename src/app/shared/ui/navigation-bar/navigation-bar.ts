import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../icon/icon';

export interface NavigationBarItem {
  id: string;
  label: string;
  icon: string;
  link: string;
}

/**
 * M3 navigation bar (bottom). Active item gets the secondary-container pill.
 *
 * <mu-navigation-bar [items]="tabs" [active]="'home'" />
 */
@Component({
  selector: 'mu-navigation-bar',
  imports: [RouterLink, Icon],
  template: `
    <nav aria-label="Navigazione principale">
      @for (item of items(); track item.id) {
        <a
          class="item"
          [routerLink]="item.link"
          [class.active]="item.id === active()"
          [attr.aria-current]="item.id === active() ? 'page' : null"
        >
          <span class="indicator">
            <mu-icon [name]="item.icon" />
          </span>
          <span class="label">{{ item.label }}</span>
        </a>
      }
    </nav>
  `,
  styles: `
    :host {
      display: block;
      background: var(--mu-surface-container);
    }
    nav {
      display: flex;
      justify-content: space-around;
      align-items: flex-start;
      box-sizing: content-box;
      height: calc(var(--mu-nav-height) - 28px);
      padding: 12px 8px calc(16px + env(safe-area-inset-bottom));
    }
    .item {
      flex: 1 1 0;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      color: var(--mu-on-surface-variant);
      -webkit-tap-highlight-color: transparent;
    }
    .indicator {
      width: 56px;
      height: 32px;
      border-radius: 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      position: relative;
      transition: background-color var(--mu-dur-medium) var(--mu-ease-standard);
    }
    .item:hover .indicator {
      background: color-mix(in srgb, var(--mu-on-surface) var(--mu-state-hover), transparent);
    }
    /* Five items share 344px at 360px wide: labels stay on one line ("Obiettivi", "Posizioni" ≈ 56px). */
    .label {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 12px;
      font-weight: 500;
      letter-spacing: 0.4px;
      color: var(--mu-on-surface-variant);
    }
    .active .indicator {
      background: var(--mu-secondary-container);
      color: var(--mu-on-secondary-container);
      animation: pill-in var(--mu-dur-medium) var(--mu-ease-spring);
    }
    .active .label {
      font-weight: 700;
      color: var(--mu-on-surface);
    }
    @keyframes pill-in {
      from { transform: scaleX(0.4); }
      to { transform: scaleX(1); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NavigationBar {
  readonly items = input.required<NavigationBarItem[]>();
  readonly active = input<string | undefined>(undefined);
}
