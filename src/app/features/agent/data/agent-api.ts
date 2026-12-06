import { HttpResourceRef, httpResource } from '@angular/common/http';
import { Injectable, Signal, computed, inject } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import {
  ApplySuggestionDto,
  ArticleDto,
  AutomationDraftDto,
  AutomationDto,
  CreateAutomationDto,
  CreateMemoryDto,
  CreateWakeDto,
  ExchangeDto,
  HubDto,
  InstrumentHitDto,
  MemoryDto,
  MessageDto,
  NotificationDto,
  PredictionsDto,
  RunDetailDto,
  RunSummaryDto,
  SettingsDto,
  SuggestionDto,
  SuggestionSnooze,
  ThreadDto,
  UpdateMemoryDto,
  UpdateSettingsDto,
  UpdateWakeDto,
  WakeDto,
} from './agent.dto';
import { isoWithOffset } from './agent-time';

/** The resource's value, or `fallback` while loading / on error (`value()` throws in the error state). */
export function valueOr<T, F>(res: HttpResourceRef<T | undefined>, fallback: F): T | F {
  return res.hasValue() ? (res.value() ?? fallback) : fallback;
}

/**
 * The agent API (`/agent/…`) for the core agent screens (7.1–7.4, 7.10–7.12). Reads are `httpResource`s created in
 * the caller's injection context and gated on a loaded session; commands return promises and throw `ApiError`.
 * The agent is household-scoped: none of these depend on the active account except chat questions.
 */
@Injectable({ providedIn: 'root' })
export class AgentApi {
  private readonly client = inject(ApiClient);
  private readonly session = inject(SessionService);

  /** Whether the person is a household admin (agent configuration is admin-only). */
  readonly isAdmin = computed(() => this.session.me()?.person.householdRole === 'admin');
  readonly personId = computed(() => this.session.me()?.person.id ?? null);

  private when(path: () => string | undefined): () => string | undefined {
    return () => (this.session.me() ? path() : undefined);
  }

  // ---------- reads (call from an injection context) ----------

  hub(): HttpResourceRef<HubDto | undefined> {
    return httpResource<HubDto>(this.when(() => api('/agent/hub')));
  }

  settings(): HttpResourceRef<SettingsDto | undefined> {
    return httpResource<SettingsDto>(this.when(() => api('/agent/settings')));
  }

  automations(): HttpResourceRef<AutomationDto[] | undefined> {
    return httpResource<AutomationDto[]>(this.when(() => api('/agent/automations')));
  }

  /** One automation (7.11 in edit mode); idle while `id()` is undefined. */
  automation(id: Signal<string | undefined>): HttpResourceRef<AutomationDto | undefined> {
    return httpResource<AutomationDto>(
      this.when(() => {
        const automationId = id();
        return automationId ? api(`/agent/automations/${encodeURIComponent(automationId)}`) : undefined;
      }),
    );
  }

  /** Wakes in `[from, to)` (max 92 days). */
  wakes(range: Signal<{ from: Date; to: Date } | null>): HttpResourceRef<WakeDto[] | undefined> {
    return httpResource<WakeDto[]>(
      this.when(() => {
        const r = range();
        if (!r) return undefined;
        const q = new URLSearchParams({ from: isoWithOffset(r.from), to: isoWithOffset(r.to) });
        return api(`/agent/wakes?${q.toString()}`);
      }),
    );
  }

  runs(limit = 50): HttpResourceRef<RunSummaryDto[] | undefined> {
    return httpResource<RunSummaryDto[]>(this.when(() => api(`/agent/runs?limit=${limit}`)));
  }

  run(id: Signal<string | undefined>): HttpResourceRef<RunDetailDto | undefined> {
    return httpResource<RunDetailDto>(
      this.when(() => {
        const runId = id();
        return runId ? api(`/agent/runs/${encodeURIComponent(runId)}`) : undefined;
      }),
    );
  }

  suggestions(status?: SuggestionDto['status']): HttpResourceRef<SuggestionDto[] | undefined> {
    return httpResource<SuggestionDto[]>(this.when(() => api(`/agent/suggestions${status ? `?status=${status}` : ''}`)));
  }

  memory(): HttpResourceRef<MemoryDto[] | undefined> {
    return httpResource<MemoryDto[]>(this.when(() => api('/agent/memory')));
  }

  predictions(outcome?: 'pending' | 'right' | 'wrong'): HttpResourceRef<PredictionsDto | undefined> {
    return httpResource<PredictionsDto>(this.when(() => api(`/agent/predictions${outcome ? `?outcome=${outcome}` : ''}`)));
  }

  news(limit = 200): HttpResourceRef<ArticleDto[] | undefined> {
    return httpResource<ArticleDto[]>(this.when(() => api(`/agent/news?limit=${limit}`)));
  }

  notifications(limit = 200): HttpResourceRef<NotificationDto[] | undefined> {
    return httpResource<NotificationDto[]>(this.when(() => api(`/notifications?limit=${limit}`)));
  }

  // ---------- commands ----------

  /** "Sveglia ora": a run on the active (or default) account. */
  wakeNow(label?: string): Promise<RunDetailDto> {
    return this.client.post<RunDetailDto>('/agent/runs', {
      accountId: this.agentAccountId() ?? undefined,
      label,
    });
  }

  pause(hours?: number): Promise<SettingsDto> {
    return this.client.post<SettingsDto>('/agent/pause', hours ? { hours } : {});
  }

  resume(): Promise<SettingsDto> {
    return this.client.post<SettingsDto>('/agent/resume');
  }

  updateSettings(body: UpdateSettingsDto): Promise<SettingsDto> {
    return this.client.put<SettingsDto>('/agent/settings', body);
  }

  toggleAutomation(id: string): Promise<AutomationDto> {
    return this.client.post<AutomationDto>(`/agent/automations/${id}/toggle`);
  }

  createAutomation(body: CreateAutomationDto): Promise<AutomationDto> {
    return this.client.post<AutomationDto>('/agent/automations', body);
  }

  updateAutomation(id: string, body: Partial<CreateAutomationDto>): Promise<AutomationDto> {
    return this.client.patch<AutomationDto>(`/agent/automations/${id}`, body);
  }

  /** Owner or household admin only. Past runs stay (they lose the link to the automation). */
  deleteAutomation(id: string): Promise<void> {
    return this.client.delete(`/agent/automations/${id}`);
  }

  runAutomation(id: string): Promise<RunDetailDto> {
    return this.client.post<RunDetailDto>(`/agent/automations/${id}/run`);
  }

  createWake(body: CreateWakeDto): Promise<WakeDto> {
    return this.client.post<WakeDto>('/agent/wakes', body);
  }

  /** Move or rename a pending wake; one that already ran, was skipped or cancelled is a 409. */
  updateWake(id: string, body: UpdateWakeDto): Promise<WakeDto> {
    return this.client.patch<WakeDto>(`/agent/wakes/${id}`, body);
  }

  cancelWake(id: string): Promise<void> {
    return this.client.delete(`/agent/wakes/${id}`);
  }

  applySuggestion(id: string): Promise<ApplySuggestionDto> {
    return this.client.post<ApplySuggestionDto>(`/agent/suggestions/${id}/apply`);
  }

  /** "Ignora"; with `snooze` the agent also stops proposing this kind on the account for a month or for good. */
  ignoreSuggestion(id: string, snooze?: SuggestionSnooze): Promise<SuggestionDto> {
    return this.client.post<SuggestionDto>(`/agent/suggestions/${id}/ignore`, snooze ? { snooze } : {});
  }

  threads(): Promise<ThreadDto[]> {
    return this.client.get<ThreadDto[]>('/agent/threads');
  }

  messages(threadId: string): Promise<MessageDto[]> {
    return this.client.get<MessageDto[]>(`/agent/threads/${threadId}/messages`);
  }

  createThread(): Promise<ThreadDto> {
    return this.client.post<ThreadDto>('/agent/threads');
  }

  /** Ask in a thread about the active account (when the agent may use it). */
  sendMessage(threadId: string, content: string): Promise<ExchangeDto> {
    return this.client.post<ExchangeDto>(`/agent/threads/${threadId}/messages`, {
      content,
      accountId: this.agentAccountId() ?? undefined,
    });
  }

  createMemory(body: CreateMemoryDto): Promise<MemoryDto> {
    return this.client.post<MemoryDto>('/agent/memory', body);
  }

  /** Correct an entry in place (text, kind); its scope, source and author stay. */
  updateMemory(id: string, body: UpdateMemoryDto): Promise<MemoryDto> {
    return this.client.patch<MemoryDto>(`/agent/memory/${id}`, body);
  }

  deleteMemory(id: string): Promise<void> {
    return this.client.delete(`/agent/memory/${id}`);
  }

  searchInstruments(q: string): Promise<InstrumentHitDto[]> {
    return this.client.get<InstrumentHitDto[]>('/instruments', { q });
  }

  /**
   * Natural language → a validated QUANDO / FA / AVVISA draft (nothing is saved). Throws a 422 on `text` when the
   * sentence is not a rule the agent can follow; see `parseProblem`.
   */
  parseAutomation(text: string, accountId?: string | null): Promise<AutomationDraftDto> {
    return this.client.post<AutomationDraftDto>('/agent/automations/parse', {
      text,
      accountId: accountId ?? undefined,
    });
  }

  /** Catalog entry (name for the QUANDO block of price and news rules). */
  instrument(id: string): Promise<InstrumentHitDto> {
    return this.client.get<InstrumentHitDto>(`/instruments/${encodeURIComponent(id)}`);
  }

  /** The active account when the person may use the agent on it, else `null` (the server picks a default). */
  agentAccountId(): string | null {
    const id = this.session.activeAccountId();
    return id && this.session.can('agent.use', id) ? id : null;
  }
}
