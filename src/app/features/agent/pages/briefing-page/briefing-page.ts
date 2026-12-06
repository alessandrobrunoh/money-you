import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Feedback, FeedbackValue } from '../../../../shared/ui/feedback/feedback';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { ActionResolution, AgentBActionCard } from '../../components/agent-b-action-card/agent-b-action-card';
import { AgentReportsApi } from '../../data/agent-reports-api';
import type { BriefingBodyDto, SuggestionDto } from '../../data/agent-reports.dto';
import { BriefingAction, toBriefing } from '../../data/agent-reports.models';

const STATUS_STATE: Record<SuggestionDto['status'], ActionResolution> = {
  open: 'open',
  applied: 'applied',
  ignored: 'ignored',
  expired: 'ignored',
};

/**
 * 7.8 Briefing AI: "In 30 secondi" summary and actionable suggestion cards. Shows the latest briefing, or the one
 * in `?id=`. Cards tied to an agent suggestion are applied/ignored on the server; `info` cards stay local.
 */
@Component({
  selector: 'mu-briefing-page',
  imports: [TopAppBar, IconButton, Menu, Page, Card, ListIcon, AgentBActionCard, Feedback, BottomSheet, TextField, Button],
  templateUrl: './briefing-page.html',
  styleUrl: './briefing-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BriefingPage {
  private readonly api = inject(AgentReportsApi);
  private readonly session = inject(SessionService);

  /** `?id=` query param (component input binding): a specific briefing instead of the latest. */
  readonly id = input<string>();

  private readonly source = this.api.reportResource<BriefingBodyDto>('briefing', this.id);
  private readonly suggestionsRes = this.api.suggestionsResource();

  protected readonly briefing = computed(() => {
    const r = this.source.report();
    return r ? toBriefing(r) : null;
  });
  protected readonly loading = this.source.loading;
  protected readonly empty = this.source.empty;
  protected readonly loadError = computed(() => {
    const e = this.source.error();
    return e ? errorMessage(e) : null;
  });

  /** Decisions not (yet) saved on the server: local `info` cards and optimistic results. */
  private readonly local = signal<Record<string, ActionResolution>>({});
  protected readonly busy = signal<string | null>(null);
  protected readonly errors = signal<Record<string, string>>({});

  protected readonly cards = computed(() => {
    const b = this.briefing();
    if (!b) return [];
    const suggestions = this.suggestionsRes.hasValue() ? this.suggestionsRes.value() : [];
    const local = this.local();
    return b.actions.map((action) => {
      const suggestion = this.suggestionFor(action, suggestions, b.runId);
      return {
        action,
        suggestion,
        state: local[action.id] ?? (suggestion ? STATUS_STATE[suggestion.status] : 'open'),
        canApply: !suggestion || this.session.can('agent.approve', suggestion.accountId ?? undefined),
      };
    });
  });

  protected readonly vote = signal<FeedbackValue>(null);

  protected readonly menuItems: MenuItem[] = [
    { value: 'reset', label: 'Ripristina suggerimenti', icon: 'restart_alt' },
    { value: 'share', label: 'Condividi', icon: 'share' },
  ];

  /** Strong authentication sheet, opened when "Applica" needs a recent password confirmation. */
  protected readonly authOpen = signal(false);
  protected readonly password = signal('');
  protected readonly authError = signal<string | null>(null);
  private pendingApply: { action: BriefingAction; suggestion: SuggestionDto } | null = null;

  /** The suggestion a card applies: same kind, preferring the briefing's run, then open ones, then the newest. */
  private suggestionFor(a: BriefingAction, all: readonly SuggestionDto[], runId: string | null): SuggestionDto | null {
    if (!a.suggestionKind || a.suggestionKind === 'info') return null;
    const rank = (s: SuggestionDto) => (s.runId && s.runId === runId ? 2 : 0) + (s.status === 'open' ? 1 : 0);
    const matches = all.filter((s) => s.kind === a.suggestionKind);
    return matches.sort((x, y) => rank(y) - rank(x) || y.createdAt.localeCompare(x.createdAt))[0] ?? null;
  }

  protected async decide(card: { action: BriefingAction; suggestion: SuggestionDto | null }, choice: ActionResolution): Promise<void> {
    const { action, suggestion } = card;
    this.setError(action.id, null);
    if (!suggestion || choice === 'open') {
      this.setLocal(action.id, choice === 'open' ? null : choice);
      return;
    }
    if (choice === 'applied') {
      await this.apply(action, suggestion);
      return;
    }
    this.busy.set(action.id);
    try {
      await this.api.ignoreSuggestion(suggestion.id);
      this.setLocal(action.id, 'ignored');
      this.suggestionsRes.reload();
    } catch (err) {
      this.fail(action.id, err);
    } finally {
      this.busy.set(null);
    }
  }

  private async apply(action: BriefingAction, suggestion: SuggestionDto): Promise<void> {
    this.busy.set(action.id);
    try {
      await this.api.applySuggestion(suggestion.id);
      this.setLocal(action.id, 'applied');
      this.suggestionsRes.reload();
    } catch (err) {
      if (err instanceof ApiError && err.needsStrongAuth) {
        this.pendingApply = { action, suggestion };
        this.password.set('');
        this.authError.set(null);
        this.authOpen.set(true);
      } else {
        this.fail(action.id, err);
      }
    } finally {
      this.busy.set(null);
    }
  }

  protected async confirmIdentity(): Promise<void> {
    const pending = this.pendingApply;
    if (!pending || !this.password()) return;
    this.busy.set(pending.action.id);
    try {
      await this.session.strongAuth({ password: this.password() });
    } catch (err) {
      this.authError.set(errorMessage(err));
      this.busy.set(null);
      return;
    }
    this.authOpen.set(false);
    this.pendingApply = null;
    await this.apply(pending.action, pending.suggestion);
  }

  protected onAuthClosed(): void {
    this.password.set('');
    this.pendingApply = null;
  }

  private fail(actionId: string, err: unknown): void {
    // 409: someone already resolved it; reload to show the saved state.
    if (err instanceof ApiError && err.status === 409) this.suggestionsRes.reload();
    this.setError(actionId, errorMessage(err));
  }

  private setLocal(id: string, state: ActionResolution | null): void {
    this.local.update((m) => {
      const next = { ...m };
      if (state) next[id] = state;
      else delete next[id];
      return next;
    });
  }

  private setError(id: string, message: string | null): void {
    this.errors.update((m) => {
      const next = { ...m };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });
  }

  protected onMenu(value: string): void {
    if (value === 'reset') {
      // Only local decisions can be undone; server-side ones stay as saved.
      const saved = new Set(this.cards().filter((c) => c.suggestion).map((c) => c.action.id));
      this.local.update((m) => Object.fromEntries(Object.entries(m).filter(([id]) => saved.has(id))));
      this.errors.set({});
    }
    if (value === 'share') {
      const month = this.briefing()?.month ?? '';
      void navigator.share?.({ title: `Briefing di ${month}` }).catch(() => undefined);
    }
  }
}
