import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { PortfolioStore } from '../../../core/data/portfolio-store';
import { CATEGORY_ROLES, CategoryRole } from '../../../core/data/category-roles';
import { HoldingDto } from '../../../core/data/portfolio.models';
import { formatNumber, formatPercent, formatPoints } from '../../../shared/format';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { BudgetMonthDto, GoalListDto } from './insights.dto';

/** Portfolio risk score (2.4 hero gauge). */
export interface RiskScore {
  value: number;
  max: number;
  level: string;
  /** Range of the profile chosen by the user. */
  profile: { from: number; to: number };
  summary: string;
}

/** A rule: `current` compared with `limit` (`min` = at least, `max` = at most). */
export interface RiskRule {
  id: string;
  title: string;
  detail: string;
  kind: 'min' | 'max';
  current: number;
  limit: number;
  link?: string;
}

export interface RiskExposure {
  label: string;
  pct: number;
  color: string;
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
  /** For an outcome: whether it meets the matching rule (same threshold as "Le regole"). */
  ok?: boolean;
}

// Local fallbacks: the API has no risk profile or risk-rule settings yet (no `/risk` endpoint), so the profile
// range and the rule limits are recommended defaults, shown as "Regole consigliate". Everything they are compared
// with comes from the API, grouped by the categories' `role` (never by their key or name).
const RISK_PROFILE = { from: 4, to: 6 };
const RULE_LIMITS = { emergencyMonths: 6, cryptoPct: 5, singleAssetPct: 50, thematicPct: 15 };

/** Typical volatility class (0–10) of what a category holds. */
const RISK_CLASS: Record<CategoryRole, number> = {
  cash: 0,
  bond: 3,
  real_estate: 4,
  commodity: 5,
  other: 5,
  equity: 6,
  thematic: 7,
  trading: 8,
  crypto: 10,
};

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

function roleOf(h: HoldingDto): CategoryRole {
  return h.category?.role ?? 'other';
}

function level(score: number): string {
  if (score < 2) return 'Molto basso';
  if (score < 4) return 'Basso';
  if (score < 6) return 'Moderato';
  if (score < 8) return 'Alto';
  return 'Molto alto';
}

/**
 * 2.4 Rischio, derived from the portfolio: there is no risk/exposure endpoint. The score is the value-weighted
 * volatility class of each holding's category role; exposure, rules and stress tests group by role
 * (`allocation.categories[].role`), so renaming a category never breaks them; months of expenses from
 * `/budget/{month}`; goals funded by liquidity from `/goals`. Provided by the page.
 */
@Injectable()
export class RiskApi {
  private readonly session = inject(SessionService);
  private readonly portfolio = inject(PortfolioStore);
  private readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));

  private readonly budgetRes = httpResource<BudgetMonthDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/budget/${new Date().toISOString().slice(0, 7)}`) : undefined;
  });
  private readonly goalsRes = httpResource<GoalListDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/goals`) : undefined;
  });

  private readonly holdings = computed(() => this.portfolio.holdings().filter((h) => !h.closedAt && h.value > 0));
  /** The allocation total of `/portfolio`, so the shares match Home's. */
  private readonly total = computed(
    () => this.portfolio.summary()?.allocation.total ?? this.holdings().reduce((s, h) => s + h.value, 0),
  );

  /** Value per category role, from the allocation of `/portfolio` (the same rows Home shows). */
  private readonly byRole = computed(() => {
    const out = new Map<CategoryRole, number>();
    for (const c of this.portfolio.summary()?.allocation.categories ?? []) {
      out.set(c.role, (out.get(c.role) ?? 0) + c.value);
    }
    return out;
  });
  private readonly roleValue = (...roles: CategoryRole[]) => roles.reduce((s, r) => s + (this.byRole().get(r) ?? 0), 0);
  /** Share of the portfolio, one decimal, as the allocation rows. */
  private readonly rolePct = (...roles: CategoryRole[]) => {
    const total = this.total();
    return total > 0 ? Math.round((this.roleValue(...roles) / total) * 1000) / 10 : 0;
  };
  /** First category with that role, for the rule's link to its allocation detail. */
  private categoryKeyOf(role: CategoryRole): string | undefined {
    return (this.portfolio.summary()?.allocation.categories ?? []).find((c) => c.role === role && c.value > 0)?.key;
  }

  /** Monthly expenses: average fixed costs (not only those due this month) + variable budget. */
  private readonly monthlyExpenses = computed(() => {
    const b = this.budgetRes.hasValue() ? this.budgetRes.value() : null;
    const v = b ? (b.fixedCostsMonthlyAverage ?? b.fixedCostsTotal) + b.variableBudget : 0;
    return v > 0 ? v : null;
  });

  private readonly emergencyMonths = computed(() => {
    const exp = this.monthlyExpenses();
    return exp ? Math.round((this.roleValue('cash') / exp) * 10) / 10 : null;
  });

  readonly score = computed<RiskScore>(() => {
    const total = this.total();
    const holdings = this.holdings();
    const riskClass = (h: HoldingDto) => RISK_CLASS[roleOf(h)] ?? 5;
    const value = total > 0 ? Math.round((holdings.reduce((s, h) => s + h.value * riskClass(h), 0) / total) * 10) / 10 : 0;
    // The category that adds most to the score.
    const byCategory = new Map<string, { label: string; points: number }>();
    for (const h of holdings) {
      const label = h.category?.label ?? 'Altro';
      const e = byCategory.get(label) ?? { label, points: 0 };
      e.points += total > 0 ? (h.value * riskClass(h)) / total : 0;
      byCategory.set(label, e);
    }
    const top = [...byCategory.values()].sort((a, b) => b.points - a.points)[0];
    const range = `${RISK_PROFILE.from}–${RISK_PROFILE.to}`;
    const where =
      value > RISK_PROFILE.to
        ? `Sopra il profilo che hai scelto (${range}).`
        : value < RISK_PROFILE.from
          ? `Sotto il profilo che hai scelto (${range}).`
          : `In linea con il profilo che hai scelto (${range}).`;
    const summary = top && total > 0 ? `${where} ${top.label} pesa di più sul punteggio.` : where;
    return { value, max: 10, level: level(value), profile: RISK_PROFILE, summary };
  });

  readonly rules = computed<RiskRule[]>(() => {
    const total = this.total();
    if (total <= 0) return [];
    const rules: RiskRule[] = [];
    const months = this.emergencyMonths();
    if (months !== null) {
      rules.push({
        id: 'emergency',
        title: `Fondo emergenza ≥ ${RULE_LIMITS.emergencyMonths} mesi`,
        detail: `${formatNumber(months, { decimals: 1 })} mesi coperti`,
        kind: 'min',
        current: months,
        limit: RULE_LIMITS.emergencyMonths,
      });
    }
    const cryptoPct = this.rolePct('crypto');
    const cryptoKey = this.categoryKeyOf('crypto');
    const over = Math.round((cryptoPct - RULE_LIMITS.cryptoPct) * 10) / 10;
    rules.push({
      id: 'crypto',
      title: `Crypto ≤ ${RULE_LIMITS.cryptoPct}% del totale`,
      detail: over > 0 ? `ora ${formatPercent(cryptoPct)} · ${formatPoints(over)} oltre il limite` : `ora ${formatPercent(cryptoPct)}`,
      kind: 'max',
      current: cryptoPct,
      limit: RULE_LIMITS.cryptoPct,
      link: cryptoKey ? `/home/allocation/${cryptoKey}` : undefined,
    });
    const biggest = [...this.holdings()].sort((a, b) => b.value - a.value)[0];
    if (biggest) {
      const pct = Math.round((biggest.value / total) * 1000) / 10;
      rules.push({
        id: 'single',
        title: `Singolo asset ≤ ${RULE_LIMITS.singleAssetPct}%`,
        detail: `${biggest.name} ${formatPercent(pct)}`,
        kind: 'max',
        current: pct,
        limit: RULE_LIMITS.singleAssetPct,
      });
    }
    // Every category with the "Tematici" role counts, whatever it is called.
    const thematicKey = this.categoryKeyOf('thematic');
    if (thematicKey) {
      const pct = this.rolePct('thematic');
      rules.push({
        id: 'thematic',
        title: `Tematici ≤ ${RULE_LIMITS.thematicPct}%`,
        detail: `ora ${formatPercent(pct)}`,
        kind: 'max',
        current: pct,
        limit: RULE_LIMITS.thematicPct,
        link: `/home/allocation/${thematicKey}`,
      });
    }
    return rules;
  });

  /** One bar per role held, biggest first, with one decimal ("Azioni/ETF 41,8%"). */
  readonly exposure = computed<RiskExposure[]>(() => {
    if (this.total() <= 0) return [];
    return CATEGORY_ROLES.map((r) => ({ label: r.label, color: ROLE_COLOR[r.value], pct: this.rolePct(r.value) }))
      .filter((e) => e.pct > 0)
      .sort((a, b) => b.pct - a.pct);
  });

  /** Whether liquidity covers the recommended months of expenses (drives the "Perdi il lavoro" tone too). */
  readonly emergencyOk = computed(() => {
    const months = this.emergencyMonths();
    return months === null ? null : months >= RULE_LIMITS.emergencyMonths;
  });

  readonly scenarios = computed<StressScenario[]>(() => {
    const equity = this.roleValue(...EQUITY_ROLES);
    const crypto = this.roleValue('crypto');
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
    const months = this.emergencyMonths();
    if (months !== null) {
      list.push({
        title: 'Perdi il lavoro',
        detail: `spese coperte da liquidità · consigliati ${RULE_LIMITS.emergencyMonths} mesi`,
        icon: 'work',
        shape: 'flower',
        outcome: `${formatNumber(months, { decimals: 1 })} mesi`,
        ok: months >= RULE_LIMITS.emergencyMonths,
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
}
