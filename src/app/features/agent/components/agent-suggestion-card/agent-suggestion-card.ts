import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Shape } from '../../../../shared/ui/shape/shape';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { MU_TONES } from '../../../../shared/ui/tone/tone';
import { AgentApi } from '../../data/agent-api';
import type { ApplySuggestionDto, SuggestionDto } from '../../data/agent.dto';

const KIND_ICON: Record<string, string> = {
  rebalance: 'balance',
  pause_plan_items: 'pause_circle',
  pause_category_buys: 'pause_circle',
  add_to_monthly_run: 'savings',
  move_contribution: 'savings',
  goal_funding_change: 'flag',
  cancel_recurring_costs: 'event_busy',
  loan_prepayment: 'credit_card',
  target_change: 'tune',
  sync_connection: 'sync',
  cash_options: 'account_balance',
};

/** `ignoredUntil` from this year on means "never again" (the server stores it as 9999-12-31). */
const FOREVER_YEAR = 9000;

/**
 * A proposal of the agent (D9: it proposes, a person with `agent.approve` decides). "Ignora" dismisses it and
 * snoozes the kind until next month; "Applica" records the decision through the API (confirming the person's
 * identity when the server wants a fresh strong authentication) and points to the screen where the person makes the
 * change: nothing is executed for them.
 */
@Component({
  selector: 'mu-agent-suggestion-card',
  imports: [Card, Shape, Icon, Button, StrongAuthSheet],
  template: `
    @let s = suggestion();
    <mu-card [gap]="10" [class.resolved]="state() !== 'open'">
      <div class="head">
        <mu-shape shape="cookie" [size]="44" [color]="colors.bg" [contentColor]="colors.fg">
          <mu-icon [name]="icon()" [size]="22" />
        </mu-shape>
        <h3 class="title">{{ s.title }}</h3>
      </div>

      @if (state() === 'open') {
        <p class="body">{{ s.body }}</p>
        @if (error(); as e) {
          <p class="mu-body-s mu-text-error error" role="alert">{{ e }}</p>
        }
        <div class="actions">
          <button mu-button="tonal" [disabled]="busy()" (click)="ignore()">Ignora</button>
          @if (canApply()) {
            <button mu-button [disabled]="busy()" (click)="apply()">Applica</button>
          }
        </div>
      } @else {
        <div class="status" role="status">
          <mu-icon [name]="state() === 'applied' ? 'check_circle' : 'do_not_disturb_on'" [size]="20" />
          <span class="status-text">{{ next()?.description ?? statusText() }}</span>
          @if (next(); as n) {
            <button mu-button="text" size="xs" (click)="open(n.link)">{{ n.title }}</button>
          }
        </div>
      }
    </mu-card>

    <mu-strong-auth-sheet message="Per approvare una proposta dell'agente inserisci la password." />
  `,
  styles: `
    :host {
      display: block;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .title {
      flex: 1 1 0;
      margin: 0;
      font-size: 16px;
      line-height: normal;
      font-weight: 400;
      letter-spacing: 0.1px;
      color: var(--mu-on-surface);
    }
    .body {
      margin: 0;
      font-size: 14px;
      line-height: 20px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface-variant);
    }
    .error {
      margin: 0;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .status {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      letter-spacing: 0.2px;
      color: var(--mu-on-surface-variant);
    }
    .resolved .status mu-icon {
      color: var(--mu-primary);
    }
    .status-text {
      flex: 1 1 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentSuggestionCard {
  private readonly agent = inject(AgentApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);

  readonly suggestion = input.required<SuggestionDto>();
  /** Fires after the proposal was applied or ignored on the server. */
  readonly resolved = output<SuggestionDto>();

  protected readonly statusLabel: Record<SuggestionDto['status'], string> = {
    open: '',
    applied: 'Approvata',
    ignored: 'Ignorata',
    expired: 'Scaduta',
  };
  protected readonly colors ={ bg: MU_TONES.secondary.container, fg: MU_TONES.secondary.onContainer };
  protected readonly icon = computed(() => KIND_ICON[this.suggestion().kind] ?? 'lightbulb');

  /** `agent.approve` on the proposal's account; household-wide proposals are for household admins. */
  protected readonly canApply = computed(() => {
    const s = this.suggestion();
    return s.accountId ? this.session.can('agent.approve', s.accountId) : this.agent.isAdmin();
  });

  /** The suggestion as last saved: the input, replaced by what "Applica" / "Ignora" returned. */
  private readonly saved = signal<SuggestionDto | null>(null);
  private readonly current = computed(() => this.saved() ?? this.suggestion());
  protected readonly state = computed(() => this.current().status);
  protected readonly statusText = computed(() => {
    const s = this.current();
    if (s.status !== 'ignored' || !s.ignoredUntil) return this.statusLabel[s.status];
    return new Date(s.ignoredUntil).getFullYear() >= FOREVER_YEAR
      ? 'Ignorata: non te la ripropongo più'
      : 'Ignorata: non te la ripropongo questo mese';
  });
  protected readonly next = signal<ApplySuggestionDto['nextStep'] | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Asks for the password (or authenticator code) when "Applica" needs a recent strong authentication. */
  private readonly auth = viewChild.required(StrongAuthSheet);

  protected async ignore(): Promise<void> {
    await this.run(async () => {
      const saved = await this.agent.ignoreSuggestion(this.suggestion().id, 'month');
      this.saved.set(saved);
      this.resolved.emit(saved);
    });
  }

  protected async apply(): Promise<void> {
    await this.run(async () => {
      const res = await this.auth().run(() => this.agent.applySuggestion(this.suggestion().id));
      if (res === undefined) return; // identity check cancelled
      this.next.set(res.nextStep);
      this.saved.set(res.suggestion);
      this.resolved.emit(res.suggestion);
    });
  }

  protected open(link: string): void {
    void this.router.navigateByUrl(link);
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
