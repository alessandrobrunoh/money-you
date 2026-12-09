import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { NavigationHistory } from '../../../core/navigation/navigation-history';
import { Icon } from '../icon/icon';

export interface NavigationBarItem {
  id: string;
  label: string;
  icon: string;
  link: string;
}

/**
 * M3 navigation bar (bottom). Active item gets the secondary-container pill. From 840px wide it lays the same
 * items out as a navigation rail (vertical, 80px); the shell places it at the left edge (app.scss).
 * Tabs open through `NavigationHistory.selectTab` (Android behaviour: tabs replace each other, back from a tab
 * root goes to Home, back from Home leaves).
 *
 * <mu-navigation-bar [items]="tabs" [active]="'home'" />
 */
@Component({
  selector: 'mu-navigation-bar',
  imports: [Icon],
  template: `
    <nav aria-label="Navigazione principale">
      @for (item of items(); track item.id) {
        <a
          class="item"
          [href]="item.link"
          (click)="select($event, item)"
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
    /* Expanded windows (≥ 840px): the same destinations as an M3 navigation rail (80px, items stacked from the top). */
    @media (min-width: 840px) {
      :host {
        overflow-y: auto;
      }
      nav {
        flex-direction: column;
        justify-content: flex-start;
        align-items: stretch;
        gap: 12px;
        box-sizing: border-box;
        height: auto;
        min-height: 100%;
        padding: 44px 0 calc(16px + env(safe-area-inset-bottom));
      }
      .item {
        flex: 0 0 auto;
        padding: 0 4px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NavigationBar {
  private readonly history = inject(NavigationHistory);

  readonly items = input.required<NavigationBarItem[]>();
  readonly active = input<string | undefined>(undefined);

  /** Plain click: open the tab without stacking tabs in history. Modified clicks (new tab/window) stay native. */
  protected select(e: MouseEvent, item: NavigationBarItem): void {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    this.history.selectTab(item.link);
  }
}
