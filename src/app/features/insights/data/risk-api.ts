import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject } from '@angular/core';
import { api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { PortfolioStore } from '../../../core/data/portfolio-store';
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
}

// Local fallbacks: the API has no risk profile or risk-rule settings yet (no `/risk` endpoint), so the profile
// range and the rule limits are the mockup defaults. Everything they are compared with comes from the API.
const RISK_PROFILE = { from: 4, to: 6 };
const RULE_LIMITS = { emergencyMonths: 6, cryptoPct: 5, singleAssetPct: 50, thematicPct: 15 };
const THEMATIC_KEY = 'tematici';

/** Typical volatility class (0–10) per kind of holding / instrument. */
const RISK_CLASS: Record<string, number> = {
  cash: 0,
  deposit: 0,
  manual: 2,
  bond: 3,
  fund: 5,
  etf: 6,
  etc: 6,
  stock: 8,
  crypto: 10,
};

type Bucket = 'equity' | 'bonds' | 'commodities' | 'cash' | 'crypto' | 'other';

function bucket(h: HoldingDto): Bucket {
  if (h.kind === 'cash' || h.kind === 'deposit') return 'cash';
  switch (h.instrument?.kind) {
    case 'etf':
    case 'stock':
    case 'fund':
      return 'equity';
    case 'bond':
      return 'bonds';
    case 'etc':
      return 'commodities';
    case 'crypto':
      return 'crypto';
    default:
      return 'other';
  }
}

function riskClass(h: HoldingDto): number {
  return RISK_CLASS[h.kind === 'security' ? (h.instrument?.kind ?? 'etf') : h.kind] ?? 5;
}

const EXPOSURE: { bucket: Bucket; label: string; color: string }[] = [
  { bucket: 'equity', label: 'Azioni', color: 'var(--mu-primary)' },
  { bucket: 'bonds', label: 'Obbligazioni', color: 'var(--mu-secondary)' },
  { bucket: 'commodities', label: 'Materie prime', color: 'var(--mu-tertiary)' },
  { bucket: 'cash', label: 'Liquidità', color: 'var(--mu-cat-cash)' },
  { bucket: 'crypto', label: 'Crypto', color: 'var(--mu-cat-crypto)' },
  { bucket: 'other', label: 'Altro', color: 'var(--mu-outline)' },
];

function level(score: number): string {
  if (score < 2) return 'Molto basso';
  if (score < 4) return 'Basso';
  if (score < 6) return 'Moderato';
  if (score < 8) return 'Alto';
  return 'Molto alto';
}

/**
 * 2.4 Rischio, derived from the holdings: there is no risk/exposure endpoint. The score is the value-weighted
 * volatility class of the holdings; exposure and stress tests come from the holdings' instrument kinds; months of
 * expenses from `/budget/{month}`; goals funded by liquidity from `/goals`. Provided by the page.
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
  private readonly total = computed(() => this.holdings().reduce((s, h) => s + h.value, 0));

  private readonly byBucket = computed(() => {
    const out = new Map<Bucket, number>();
    for (const h of this.holdings()) out.set(bucket(h), (out.get(bucket(h)) ?? 0) + h.value);
    return out;
  });

  /** Monthly expenses: fixed costs + variable budget of the current month. */
  private readonly monthlyExpenses = computed(() => {
    const b = this.budgetRes.hasValue() ? this.budgetRes.value() : null;
    const v = b ? b.fixedCostsTotal + b.variableBudget : 0;
    return v > 0 ? v : null;
  });

  private readonly emergencyMonths = computed(() => {
    const exp = this.monthlyExpenses();
    return exp ? Math.round(((this.byBucket().get('cash') ?? 0) / exp) * 10) / 10 : null;
  });

  readonly score = computed<RiskScore>(() => {
    const total = this.total();
    const holdings = this.holdings();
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
    const crypto = this.holdings().filter((h) => bucket(h) === 'crypto');
    const cryptoPct = Math.round(((this.byBucket().get('crypto') ?? 0) / total) * 1000) / 10;
    const cryptoKey = crypto[0]?.category?.key;
    const over = cryptoPct - RULE_LIMITS.cryptoPct;
    rules.push({
      id: 'crypto',
      title: `Crypto ≤ ${RULE_LIMITS.cryptoPct}% del totale`,
      detail: over > 0 ? `ora ${formatPercent(cryptoPct)} · ${formatPoints(over)}` : `ora ${formatPercent(cryptoPct)}`,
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
    const thematic = this.portfolio.category(THEMATIC_KEY);
    if (thematic) {
      rules.push({
        id: 'thematic',
        title: `${thematic.label} ≤ ${RULE_LIMITS.thematicPct}%`,
        detail: `ora ${formatPercent(thematic.actualPct)}`,
        kind: 'max',
        current: thematic.actualPct,
        limit: RULE_LIMITS.thematicPct,
        link: `/home/allocation/${THEMATIC_KEY}`,
      });
    }
    return rules;
  });

  readonly exposure = computed<RiskExposure[]>(() => {
    const total = this.total();
    if (total <= 0) return [];
    return EXPOSURE.map((e) => ({ label: e.label, color: e.color, pct: Math.round(((this.byBucket().get(e.bucket) ?? 0) / total) * 1000) / 10 })).filter(
      (e) => e.pct > 0,
    );
  });

  readonly scenarios = computed<StressScenario[]>(() => {
    const equity = this.byBucket().get('equity') ?? 0;
    const crypto = this.byBucket().get('crypto') ?? 0;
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
        detail: 'spese coperte da liquidità',
        icon: 'work',
        shape: 'flower',
        outcome: `${formatNumber(months, { decimals: 1 })} mesi`,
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
