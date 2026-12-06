import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiClient, api } from '../../../../core/api/api-client';
import { errorMessage } from '../../../../core/api/api-error';
import { PreferencesDto } from '../../../../core/api/models';
import { SessionService } from '../../../../core/auth/session';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AI_MODES, AI_PERMISSIONS, AiMode } from '../../data/settings.config';

/** `GET /agent/usage?months=1` row. */
interface UsageMonth {
  month: string;
  calls: number;
}

interface ThreadDto {
  id: string;
}

/**
 * 1.10 AI e privacy — where the model runs (`aiMode` in `/me/preferences`), the agent's fixed permissions, this
 * month's AI requests (`/agent/usage`) and applied suggestions, and "Cancella cronologia chat" (deletes the
 * caller's own chat threads, `DELETE /agent/threads/{id}`).
 */
@Component({
  selector: 'mu-ai-privacy-page',
  imports: [RouterLink, TopAppBar, Page, SectionHeader, RadioGroup, RadioCard, List, ListItem, ListIcon, Button, BottomActions, Callout],
  templateUrl: './ai-privacy-page.html',
  styleUrl: './ai-privacy-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiPrivacyPage {
  private readonly client = inject(ApiClient);
  private readonly session = inject(SessionService);

  protected readonly modes = AI_MODES;
  protected readonly permissions = AI_PERMISSIONS;

  private readonly signedIn = computed(() => this.session.me() !== null);
  private readonly prefsRes = httpResource<PreferencesDto>(() => (this.signedIn() ? api('/me/preferences') : undefined));
  private readonly usageRes = httpResource<UsageMonth[]>(() => (this.signedIn() ? api('/agent/usage?months=1') : undefined));
  private readonly appliedRes = httpResource<unknown[]>(() =>
    this.signedIn() ? api('/agent/suggestions?status=applied') : undefined,
  );
  private readonly threadsRes = httpResource<ThreadDto[]>(() => (this.signedIn() ? api('/agent/threads') : undefined));

  /** Follows the server; changed optimistically and reverted if the PATCH fails. */
  protected readonly aiMode = linkedSignal<AiMode>(() =>
    this.prefsRes.hasValue() ? this.prefsRes.value().aiMode : 'cloud_anonymized',
  );

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly activitySummary = computed(() => {
    if (!this.usageRes.hasValue()) return '';
    const requests = this.usageRes.value()[0]?.calls ?? 0;
    const approved = this.appliedRes.hasValue() ? this.appliedRes.value().length : 0;
    if (!requests && !approved) return 'Nessuna richiesta questo mese';
    return `${requests} ${requests === 1 ? 'richiesta' : 'richieste'} questo mese · ${approved} ${approved === 1 ? 'modifica approvata' : 'modifiche approvate'}`;
  });

  protected readonly threadCount = computed(() => (this.threadsRes.hasValue() ? this.threadsRes.value().length : 0));
  protected readonly historyCleared = computed(() => this.threadsRes.hasValue() && this.threadCount() === 0);

  protected async setMode(mode: AiMode): Promise<void> {
    const previous = this.prefsRes.hasValue() ? this.prefsRes.value().aiMode : this.aiMode();
    if (mode === previous) return;
    this.aiMode.set(mode);
    this.error.set(null);
    try {
      const prefs = await this.client.patch<PreferencesDto>('/me/preferences', { aiMode: mode });
      this.prefsRes.set(prefs);
    } catch (err) {
      this.aiMode.set(previous);
      this.error.set(errorMessage(err));
    }
  }

  protected async clearHistory(): Promise<void> {
    if (this.busy() || !this.threadsRes.hasValue()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      for (const t of this.threadsRes.value()) await this.client.delete(`/agent/threads/${t.id}`);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.threadsRes.reload();
      this.busy.set(false);
    }
  }
}
