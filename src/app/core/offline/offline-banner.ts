import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { DayPipe, TimePipe } from '../../shared/format/format-pipes';
import { dayOffset } from '../../shared/format/dates';
import { Icon } from '../../shared/ui/icon/icon';
import { Snackbar } from '../../shared/ui/snackbar/snackbar';
import { OfflineStatus } from './offline-status';

/**
 * Slim strip at the top of the app while it is offline: "Offline · dati aggiornati alle 14:32" when a screen shows
 * cached data (see `offlineInterceptor`), plain "Sei offline" otherwise. It disappears on reconnect; if cached data
 * is still on screen then, a snackbar offers to reload it. The text sits in a polite live region, so screen readers
 * announce going offline and the data's age.
 *
 * The shell draws it once (`<mu-offline-banner />` in `app.html`).
 */
@Component({
  selector: 'mu-offline-banner',
  imports: [Icon, TimePipe, DayPipe],
  template: `
    <div class="live" role="status" aria-live="polite">
      @if (status.offline()) {
        <div class="banner">
          <mu-icon name="cloud_off" [size]="18" />
          <span class="mu-label-l text">
            @if (status.cachedAt(); as at) {
              Offline · dati aggiornati
              @if (today()) {
                alle {{ at | time }}
              } @else {
                al {{ at | day }}, {{ at | time }}
              }
            } @else {
              Sei offline
            }
          </span>
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .banner {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-height: 32px;
      padding: 6px var(--mu-page-gutter, 16px);
      padding-top: calc(6px + env(safe-area-inset-top));
      box-sizing: border-box;
      background: var(--mu-warning-container);
      color: var(--mu-on-warning-container);
      animation: banner-in var(--mu-dur-medium) var(--mu-ease-emphasized);
    }
    .text {
      min-width: 0;
      text-align: center;
    }
    @keyframes banner-in {
      from {
        opacity: 0;
        transform: translateY(-100%);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .banner {
        animation: none;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OfflineBanner {
  protected readonly status = inject(OfflineStatus);
  private readonly snackbar = inject(Snackbar);

  protected readonly today = computed(() => {
    const at = this.status.cachedAt();
    return at !== null && dayOffset(at) === 0;
  });

  constructor() {
    let wasOffline = this.status.offline();
    effect(() => {
      const offline = this.status.offline();
      if (wasOffline && !offline && untracked(this.status.showingCache)) {
        this.snackbar.show('Sei di nuovo online', { action: 'Aggiorna', onAction: () => document.location.reload() });
      }
      wasOffline = offline;
    });
  }
}
