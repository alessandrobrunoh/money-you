import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { HomeMorningReport, HomePlanSummary } from './home.models';
import { MonthlyRunDto, NotificationDto, ReportDetailDto, ReportSummaryDto, WakeDto } from './home.dto';

const MONTH = new Intl.DateTimeFormat('it-IT', { month: 'long' });
const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

/**
 * Home (2.1) data beyond the portfolio: this month's run of the plan, the latest morning report, the agent's next
 * run and unread notifications. Provided by `HomePage`, so it refetches on every visit.
 */
@Injectable()
export class HomeApi {
  private readonly session = inject(SessionService);
  private readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));

  private readonly runRes = httpResource<MonthlyRunDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/monthly-runs/current`) : undefined;
  });
  private readonly morningListRes = httpResource<ReportSummaryDto[]>(() =>
    this.session.me() ? api('/agent/reports?kind=morning&limit=1') : undefined,
  );
  private readonly latestMorning = computed(() => (this.morningListRes.hasValue() ? this.morningListRes.value()[0] : undefined));
  private readonly morningRes = httpResource<ReportDetailDto>(() => {
    const r = this.latestMorning();
    return r ? api(`/agent/reports/${r.id}`) : undefined;
  });
  private readonly wakesRes = httpResource<WakeDto[]>(() => (this.session.me() ? api('/agent/wakes') : undefined));
  private readonly unreadRes = httpResource<NotificationDto[]>(() =>
    this.session.me() ? api('/notifications?unread=true&limit=50') : undefined,
  );

  /** `null` while loading or when the account has no active plan (the card is hidden). */
  readonly plan = computed<HomePlanSummary | null>(() => {
    if (!this.runRes.hasValue()) return null;
    const run = this.runRes.value();
    const [y, m] = run.month.split('-').map(Number);
    return {
      month: MONTH.format(new Date(y, m - 1, 1)),
      doneItems: run.progress.itemsDone,
      totalItems: run.progress.itemsTotal,
      paid: run.progress.done,
      amount: run.progress.planned,
      pct: run.progress.pct,
      dueDay: new Date(y, m, 0).getDate(),
      daysLeft: run.progress.daysLeft,
    };
  });

  /** Morning report teaser; `null` when the agent has not written one yet. */
  readonly morningReport = computed<HomeMorningReport | null>(() => {
    const r = this.latestMorning();
    // The report is about one account: don't show Personale's report on Cointestato.
    if (!r || (r.accountId && r.accountId !== this.accountId())) return null;
    const today = new Date().toISOString().slice(0, 10);
    const fresh = !r.read && r.createdAt.slice(0, 10) === today;
    const news = this.morningRes.hasValue() ? (this.morningRes.value().body.news?.length ?? 0) : null;
    const parts: string[] = [];
    if (news !== null) parts.push(news === 0 ? 'nessuna notizia rilevante' : news === 1 ? '1 notizia rilevante' : `${news} notizie rilevanti`);
    const next = this.nextWake();
    if (next) parts.push(`prossimo giro ${TIME.format(new Date(next.scheduledAt))}`);
    return {
      title: fresh ? 'Report del mattino pronto' : r.title,
      subtitle: parts.join(' · '),
      link: '/agent/reports/morning',
    };
  });

  private readonly nextWake = computed(() => {
    const now = Date.now();
    const wakes = this.wakesRes.hasValue() ? this.wakesRes.value() : [];
    return (
      wakes
        .filter((w) => w.status === 'pending' && Date.parse(w.scheduledAt) > now)
        .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))[0] ?? null
    );
  });

  /** Unread in-app notifications (dot on the bell). */
  readonly unread = computed(() => (this.unreadRes.hasValue() ? this.unreadRes.value().length : 0));
}
