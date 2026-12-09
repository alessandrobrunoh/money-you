import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { CategoryRole } from '../../../core/data/category-roles';
import { formatEuro, formatNumber, formatPercent, formatPoints } from '../../../shared/format';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { GoalListDto } from './insights.dto';
import { PutRiskRulesBody, RiskEmergencyDto, RiskReportDto, RiskRuleCheckDto, RiskRulesDto } from './risk.dto';

/** Portfolio risk score (2.4 hero gauge). */
export interface RiskScore {
  value: number;
  max: number;
  level: string;
  /** Range of the profile chosen by the user. */
  profile: { from: number; to: number };
  summary: string;
}

/** Which rule an edit sheet changes. */
export type RiskRuleTarget =
  | { kind: 'emergency' }
  | { kind: 'single' }
  | { kind: 'role'; role: CategoryRole }
  | { kind: 'profile' };

/** A rule as the page lists it: `current` against `limit` (`min` = at least, `max` = at most). */
export interface RiskRule {
  id: string;
  target: RiskRuleTarget;
  title: string;
  detail: string;
  kind: 'min' | 'max';
  current: number | null;
  limit: number;
  /** `null` when it cannot be measured (emergency fund without a budget). */
  ok: boolean | null;
  /** Bar length, 0–100. */
  progress: number;
  /** Where the number comes from (allocation detail, the goal, the budget). */
  link?: string;
  linkLabel?: string;
}

export interface RiskExposure {
  label: string;
  pct: number;
  color: string;
  maxPct: number | null;
}

export interface StressScenario {
  title: string;
  detail: string;
  icon: string;
  shape: ShapeName;
  /** Loss in euro (positive number); omit for non-monetary scenarios. */
  loss?: number;
  /** Text shown instead of a loss ("6,2 mesi"). */
  outcome?: string;
  /** For an outcome: whether it meets the matching rule (the emergency-fund rule). */
  ok?: boolean | null;
}

/** Share hit by "Azioni −30%" and the 2008 crisis: every kind of equity. */
const EQUITY_ROLES: readonly CategoryRole[] = ['equity', 'thematic', 'trading'];

/** Bar colour of each role in "Esposizione". */
const ROLE_COLOR: Record<CategoryRole, string> = {
  cash: 'var(--mu-cat-cash)',
  equity: 'var(--mu-primary)',
  bond: 'var(--mu-secondary)',
  thematic: 'var(--mu-cat-thematic)',
  crypto: 'var(--mu-cat-crypto)',
  trading: 'var(--mu-cat-trading)',
  commodity: 'var(--mu-gold)',
  real_estate: 'var(--mu-tertiary)',
  other: 'var(--mu-outline)',
};

/** Limits read as people write them: "5%", "12,5%". */
export function limitPct(v: number): string {
  return formatPercent(v, { decimals: Number.isInteger(v) ? 0 : 1 });
}

/** "6 mesi", "1 mese", "4,5 mesi". */
export function months(v: number): string {
  const text = formatNumber(v, { decimals: Number.isInteger(v) ? 0 : 1 });
  return `${text} ${v === 1 ? 'mese' : 'mesi'}`;
}

function level(score: number): string {
  if (score < 2) return 'Molto basso';
  if (score < 4) return 'Basso';
  if (score < 6) return 'Moderato';
  if (score < 8) return 'Alto';
  return 'Molto alto';
}

function emergencyDetail(e: RiskEmergencyDto): string {
  if (e.coveredMonths === null || e.target === null) return 'Imposta il budget del mese per misurarlo';
  const from = e.source === 'goal' ? `obiettivo «${e.goalName}»` : 'liquidità del conto';
  return `${formatNumber(e.coveredMonths, { decimals: 1 })} mesi coperti · ${formatEuro(e.covered)} di ${formatEuro(e.target)} (${from})`;
}

function progress(c: RiskRuleCheckDto): number {
  if (c.current === null) return 0;
  if (c.limit <= 0) return c.current > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, (c.current / c.limit) * 100));
}

/**
 * 2.4 Rischio from `GET /accounts/{a}/risk`: the server evaluates the account's rules (saved or recommended) on the
 * live holdings, the budget's monthly expenses and the emergency-fund goal. The page edits the rules with
 * `PUT …/risk/rules` and resets them with `DELETE …/risk/rules`. Provided by the page.
 */
@Injectable()
export class RiskApi {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);
  readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));

  private readonly reportRes = httpResource<RiskReportDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/risk`) : undefined;
  });
  private readonly goalsRes = httpResource<GoalListDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/goals`) : undefined;
  });

  readonly report = computed(() => (this.reportRes.hasValue() ? this.reportRes.value() : null));
  readonly error = this.reportRes.error;
  readonly loading = this.reportRes.isLoading;
  readonly rulesDto = computed<RiskRulesDto | null>(() => this.report()?.rules ?? null);

  reload(): void {
    this.reportRes.reload();
    this.goalsRes.reload();
  }

  readonly score = computed<RiskScore | null>(() => {
    const r = this.report();
    if (!r) return null;
    const s = r.score;
    const range = `${formatNumber(s.profileMin, { decimals: Number.isInteger(s.profileMin) ? 0 : 1 })}–${formatNumber(s.profileMax, { decimals: Number.isInteger(s.profileMax) ? 0 : 1 })}`;
    const where =
      s.position === 'above'
        ? `Sopra il profilo che hai scelto (${range}).`
        : s.position === 'below'
          ? `Sotto il profilo che hai scelto (${range}).`
          : `In linea con il profilo che hai scelto (${range}).`;
    const summary = s.topCategory && r.total > 0 ? `${where} ${s.topCategory} pesa di più sul punteggio.` : where;
    return { value: s.value, max: s.max, level: level(s.value), profile: { from: s.profileMin, to: s.profileMax }, summary };
  });

  readonly rules = computed<RiskRule[]>(() => {
    const r = this.report();
    if (!r) return [];
    return r.checks.map((c) => {
      const base = { id: c.id, kind: c.kind, current: c.current, limit: c.limit, ok: c.ok, progress: progress(c) };
      if (c.id === 'emergency_fund') {
        const e = r.emergency;
        return {
          ...base,
          target: { kind: 'emergency' } as const,
          title: `Fondo emergenza ≥ ${months(c.limit)} di spese`,
          detail: emergencyDetail(e),
          ...(e.monthlyExpenses === null
            ? { link: '/budget', linkLabel: 'Imposta il budget' }
            : e.goalId
              ? { link: `/goals/${e.goalId}`, linkLabel: 'Vedi l’obiettivo' }
              : {}),
        };
      }
      const current = c.current ?? 0;
      const over = Math.round((current - c.limit) * 10) / 10;
      const now = `ora ${formatPercent(current, { decimals: 1 })}`;
      const overText = over > 0 ? ` · ${formatPoints(over, { signed: false })} oltre il limite` : '';
      if (c.id === 'single_holding') {
        return {
          ...base,
          target: { kind: 'single' } as const,
          title: `Singola posizione ≤ ${limitPct(c.limit)}`,
          detail: c.holdingName ? `${c.holdingName} ${formatPercent(current, { decimals: 1 })}${overText}` : now,
        };
      }
      return {
        ...base,
        target: { kind: 'role', role: c.role as CategoryRole } as const,
        title: `${c.label} ≤ ${limitPct(c.limit)} del totale`,
        detail: `${now}${overText}`,
        ...(c.categoryKey ? { link: `/home/allocation/${c.categoryKey}`, linkLabel: 'Vedi la categoria' } : {}),
      };
    });
  });

  /** Every role held or limited, biggest first, always with one decimal (H16). */
  readonly exposure = computed<RiskExposure[]>(() =>
    (this.report()?.exposure ?? []).map((e) => ({
      label: e.label,
      pct: e.pct,
      color: ROLE_COLOR[e.role] ?? 'var(--mu-outline)',
      maxPct: e.maxPct,
    })),
  );

  readonly emergency = computed(() => this.report()?.emergency ?? null);

  readonly scenarios = computed<StressScenario[]>(() => {
    const r = this.report();
    if (!r) return [];
    const value = (roles: readonly CategoryRole[]) =>
      r.exposure.filter((e) => roles.includes(e.role)).reduce((s, e) => s + e.value, 0);
    const equity = value(EQUITY_ROLES);
    const crypto = value(['crypto']);
    const list: StressScenario[] = [
      { title: 'Azioni −30%', detail: 'come marzo 2020', icon: 'trending_down', shape: 'cookie', loss: Math.round(equity * 0.3) },
      { title: 'Crypto −60%', detail: 'come il 2022', icon: 'currency_bitcoin', shape: 'square', loss: Math.round(crypto * 0.6) },
      {
        title: 'Crisi 2008 simulata',
        detail: 'azioni −50%, crypto −80%',
        icon: 'crisis_alert',
        shape: 'circle',
        loss: Math.round(equity * 0.5 + crypto * 0.8),
      },
    ];
    const e = r.emergency;
    if (e.coveredMonths !== null) {
      // Same figure and threshold as the emergency-fund rule, so the tone always agrees with it (H4).
      list.push({
        title: 'Perdi il lavoro',
        detail: `spese coperte ${e.source === 'goal' ? 'dal fondo emergenza' : 'dalla liquidità'} · la tua regola: ${months(e.months)}`,
        icon: 'work',
        shape: 'flower',
        outcome: months(e.coveredMonths),
        ok: e.ok,
      });
    }
    return list;
  });

  /** Goals kept in liquidity are not hit by the scenarios. */
  readonly goalsNote = computed(() => {
    const goals = (this.goalsRes.hasValue() ? this.goalsRes.value().goals : []).filter(
      (g) => g.holdingPolicy === 'liquid' && !g.achievedAt && !g.archivedAt,
    );
    if (!goals.length) return '';
    const names = goals.map((g) => `“${g.name}”`);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
    return names.length === 1
      ? `L'obiettivo ${list} non è toccato dagli scenari: è finanziato da liquidità.`
      : `Gli obiettivi ${list} non sono toccati dagli scenari: sono finanziati da liquidità.`;
  });

  /** The rules as a `PUT` body, to change one field and send the rest unchanged. */
  body(rules: RiskRulesDto): PutRiskRulesBody {
    return {
      emergencyFundMonths: rules.emergencyFundMonths,
      maxSingleHoldingPct: rules.maxSingleHoldingPct,
      profileMin: rules.profileMin,
      profileMax: rules.profileMax,
      roleLimits: rules.roleLimits.filter((l) => l.maxPct !== null).map((l) => ({ role: l.role, maxPct: l.maxPct })),
    };
  }

  async save(body: PutRiskRulesBody): Promise<RiskRulesDto> {
    const id = this.accountId();
    if (!id) throw new Error('Nessun conto attivo');
    const out = await this.client.put<RiskRulesDto>(`/accounts/${id}/risk/rules`, body);
    this.reload();
    return out;
  }

  async reset(): Promise<RiskRulesDto> {
    const id = this.accountId();
    if (!id) throw new Error('Nessun conto attivo');
    const out = await this.client.delete<RiskRulesDto>(`/accounts/${id}/risk/rules`);
    this.reload();
    return out;
  }
}
