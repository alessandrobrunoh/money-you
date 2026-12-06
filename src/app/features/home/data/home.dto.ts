/**
 * API shapes read by Home (2.1) and the allocation detail (2.2). Mirrors the backend DTOs in
 * `routes/plans/monthly.rs`, `routes/agent/{reports,suggestions,wakes}.rs` and `routes/households/notifications.rs`.
 */

/** `GET /accounts/{a}/monthly-runs/current` (items omitted: Home only needs the progress). */
export interface MonthlyRunDto {
  id: string;
  /** `YYYY-MM`. */
  month: string;
  status: string;
  planName: string;
  planNumber: number;
  totalAmount: number;
  progress: {
    planned: number;
    done: number;
    remaining: number;
    pct: number;
    itemsDone: number;
    itemsTotal: number;
    completed: boolean;
    daysLeft: number;
  };
}

/** `GET /agent/reports?kind=morning&limit=1`. */
export interface ReportSummaryDto {
  id: string;
  kind: 'morning' | 'weekly' | 'special' | 'briefing';
  number: number;
  title: string;
  accountId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  read: boolean;
  createdAt: string;
}

/** `GET /agent/reports/{id}`: `body` is free-form JSON written by the agent; Home only counts `news`. */
export interface ReportDetailDto extends ReportSummaryDto {
  body: { news?: unknown[] } & Record<string, unknown>;
}

/** `GET /agent/wakes`: the agent's next scheduled runs. */
export interface WakeDto {
  id: string;
  kind: 'scheduled' | 'autonomous';
  label: string;
  scheduledAt: string;
  status: string;
}

/** `GET /notifications?unread=true`. */
export interface NotificationDto {
  id: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdAt: string;
}

/** `GET /agent/suggestions?status=open`. */
export interface SuggestionDto {
  id: string;
  accountId: string | null;
  kind: string;
  title: string;
  body: string;
  /** Kind-specific; `add_to_monthly_run` carries `{ amount, category, instrument? }`. */
  payload: Record<string, unknown>;
  status: 'open' | 'ignored' | 'applied' | 'expired';
  createdAt: string;
}

/** `POST /agent/suggestions/{id}/apply`: the decision is recorded, `nextStep.link` says where to finish it. */
export interface ApplySuggestionResponse {
  suggestion: SuggestionDto;
  nextStep: { title: string; description: string; link: string };
}
