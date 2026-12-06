import { httpResource } from '@angular/common/http';
import { Injectable, Signal, computed, effect, inject, resource, untracked } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import type {
  ApplySuggestionDto,
  ArticleDto,
  InstrumentDto,
  MemoryEntryDto,
  PredictionsDto,
  ReportDetailDto,
  ReportKindDto,
  ReportSummaryDto,
  SuggestionDto,
  SuggestionSnooze,
} from './agent-reports.dto';

/**
 * Reports, briefing, news and suggestions of the household's agent (`/agent/...`, household-scoped) and catalog
 * lookups (`/instruments/{id}`). The `*Resource` methods create `httpResource`s and must be called from an
 * injection context (component field initialisers); they reload when the signed-in person changes.
 */
@Injectable({ providedIn: 'root' })
export class AgentReportsApi {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);
  /** Person id, so resources refetch after login or a household switch. */
  private readonly me = computed(() => this.session.me()?.person.id ?? null);

  /** All reports, newest first (7.7). */
  reportsResource(kind?: ReportKindDto) {
    return httpResource<ReportSummaryDto[]>(() =>
      this.me() ? { url: api('/agent/reports'), params: { limit: 100, ...(kind ? { kind } : {}) } } : undefined,
    );
  }

  /**
   * One report: the one in `id()` (`?id=` on the report pages) or else the latest of `kind`, preferring the
   * active account's. Marks it as read once loaded.
   */
  reportResource<B>(kind: ReportKindDto, id: Signal<string | undefined>) {
    const latest = httpResource<ReportSummaryDto[]>(() =>
      this.me() && !id() ? { url: api('/agent/reports'), params: { kind, limit: 20 } } : undefined,
    );
    const targetId = computed(() => {
      const explicit = id();
      if (explicit) return explicit;
      const rows = latest.hasValue() ? latest.value() : [];
      const account = this.session.activeAccountId();
      return (rows.find((r) => r.accountId === account || r.accountId === null) ?? rows[0])?.id;
    });
    const detail = httpResource<ReportDetailDto<B>>(() => {
      const target = targetId();
      return this.me() && target ? api(`/agent/reports/${target}`) : undefined;
    });
    effect(() => {
      const r = detail.hasValue() ? detail.value() : undefined;
      if (r && !r.read) untracked(() => void this.markRead(r.id));
    });
    const loaded = computed(() => (detail.hasValue() ? detail.value() : null));
    return {
      report: loaded,
      /** True while loading, false once there is a report or there is none. */
      loading: computed(() => latest.isLoading() || detail.isLoading()),
      /** The household has no report of this kind yet. */
      empty: computed(() => !id() && latest.hasValue() && latest.value().length === 0),
      error: computed(() => detail.error() ?? latest.error() ?? null),
      reload: () => (id() ? detail.reload() : latest.reload()),
    };
  }

  markRead(id: string): Promise<ReportSummaryDto> {
    return this.client.post<ReportSummaryDto>(`/agent/reports/${id}/read`);
  }

  predictionsResource() {
    return httpResource<PredictionsDto>(() => (this.me() ? api('/agent/predictions') : undefined));
  }

  memoryResource() {
    return httpResource<MemoryEntryDto[]>(() => (this.me() ? api('/agent/memory') : undefined));
  }

  suggestionsResource() {
    return httpResource<SuggestionDto[]>(() => (this.me() ? api('/agent/suggestions') : undefined));
  }

  /** "Ignora"; with `snooze` the agent also stops proposing this kind on the account for a month or for good. */
  ignoreSuggestion(id: string, snooze?: SuggestionSnooze): Promise<SuggestionDto> {
    return this.client.post<SuggestionDto>(`/agent/suggestions/${id}/ignore`, snooze ? { snooze } : {});
  }

  /** Needs `agent.approve` on the suggestion's account and a recent strong authentication. */
  applySuggestion(id: string): Promise<ApplySuggestionDto> {
    return this.client.post<ApplySuggestionDto>(`/agent/suggestions/${id}/apply`);
  }

  newsResource() {
    return httpResource<ArticleDto[]>(() => (this.me() ? { url: api('/agent/news'), params: { limit: 100 } } : undefined));
  }

  /** Catalog entries (with latest quote) for the given instrument ids. */
  instrumentsResource(ids: Signal<readonly string[]>) {
    return resource({
      params: () => {
        const list = [...new Set(ids())].sort();
        return list.length ? list : undefined;
      },
      loader: ({ params }) => Promise.all(params.map((id) => this.client.get<InstrumentDto>(`/instruments/${id}`))),
    });
  }
}
