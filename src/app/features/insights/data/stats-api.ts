import { httpResource } from '@angular/common/http';
import { Injectable, computed, inject, resource, signal } from '@angular/core';
import { ApiClient, api } from '../../../core/api/api-client';
import { SessionService } from '../../../core/auth/session';
import { PortfolioStore } from '../../../core/data/portfolio-store';
import { HistoryDto, HistoryPointDto } from '../../../core/data/portfolio.models';
import type { AxisTick, BarDatum, BarListItem, HeatTile } from '../../../shared/charts';
import { formatDay, formatEuro, formatMonth, formatNumber, formatPercent } from '../../../shared/format';
import { fullDay, isoDate, monthInitial, monthLong, monthShort, monthsAgo, monthYear } from './dates';
import { BudgetMonthDto, MonthlyRunSummaryDto, TaxReportDto, TransactionDto, TransactionPageDto } from './insights.dto';
import { annualizedPct, maxDrawdown, monthlyReturns, spanDays, twrPct, volatilityPct } from './performance';
import { STATS_PERIOD_TITLE, StatsKpi, StatsPeriod, StatsPeriodData } from './stats.models';

const EMPTY_HISTORY: HistoryPointDto[] = [];

/** "+1,8", "−0,6", "+2,0": always one decimal, so the tiles line up. */
const heatText = (v: number) => formatNumber(v, { decimals: 1, signed: true });

/** Ticks under the chart. Few of them, so they never collide at 360 px. */
const AXIS_TICKS = 4;

/**
 * About four x-axis labels evenly spread in time (not in points: the history can skip days), each placed under the
 * nearest point: "6 nov" for 1M/3M, "mar" within one year, "mar 26" across years, "2024" over long spans.
 */
function axisTicks(points: readonly HistoryPointDto[], period: StatsPeriod): AxisTick[] {
  if (points.length < 2) return points.length ? [{ index: 0, label: formatDay(points[0].day, { year: 'never' }) }] : [];
  const times = points.map((p) => isoDate(p.day).getTime());
  const t0 = times[0];
  const t1 = times[times.length - 1];
  const sameYear = points[0].day.slice(0, 4) === points[points.length - 1].day.slice(0, 4);
  const longSpan = spanDays(points) > 730;
  const label = (day: string) => {
    if (period === '1m' || period === '3m') return formatDay(day, { year: 'never' });
    if (longSpan) return day.slice(0, 4);
    return sameYear ? formatMonth(day, { year: 'never' }) : `${formatMonth(day, { year: 'never' })} ${day.slice(2, 4)}`;
  };
  const ticks: AxisTick[] = [];
  for (let k = 0; k < AXIS_TICKS; k++) {
    const target = t0 + ((t1 - t0) * k) / (AXIS_TICKS - 1);
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - target) < Math.abs(times[best] - target)) best = i;
    if (ticks.some((t) => t.index === best)) continue;
    ticks.push({ index: best, label: label(points[best].day) });
  }
  // Two ticks with the same text ("2025 · 2025") read as a bug: keep the first of each.
  return ticks.filter((t, i) => i === 0 || t.label !== ticks[i - 1].label);
}

function pctText(v: number | null, signed = false): string {
  return v === null ? '—' : formatPercent(v, { signed });
}

function toneOf(v: number | null): 'success' | 'error' | undefined {
  if (v === null || v === 0) return undefined;
  return v > 0 ? 'success' : 'error';
}

/**
 * 2.3 Statistiche data. The API exposes the value history per range (`1m`, `3m`, `1y`, `all`), the monthly runs,
 * the budget, the taxes report and the transactions; returns, volatility and drawdowns are derived from the history
 * (see `performance.ts`). "6M" is the last six months of the `1y` series. Provided by the page.
 */
@Injectable()
export class StatsApi {
  private readonly session = inject(SessionService);
  private readonly client = inject(ApiClient);
  private readonly portfolio = inject(PortfolioStore);
  private readonly accountId = computed(() => (this.session.me() ? this.session.activeAccountId() : null));

  /**
   * Ranges fetched so far: the whole history (risk tiles, monthly returns) and the default "1A" at once, the others
   * the first time their button is chosen ({@link select}).
   */
  private readonly wanted = signal<ReadonlySet<StatsPeriod>>(new Set<StatsPeriod>(['1a', 'tutto']));

  private history(period: StatsPeriod, range: string) {
    return httpResource<HistoryDto>(() => {
      const id = this.wanted().has(period) ? this.accountId() : null;
      return id ? api(`/accounts/${id}/portfolio/history?range=${range}`) : undefined;
    });
  }

  private readonly h1m = this.history('1m', '1m');
  private readonly h3m = this.history('3m', '3m');
  private readonly hYtd = this.history('ytd', 'ytd');
  private readonly h1y = this.history('1a', '1y');
  private readonly hAll = this.history('tutto', 'all');

  private readonly byPeriod: Record<StatsPeriod, ReturnType<StatsApi['history']>> = {
    '1m': this.h1m,
    '3m': this.h3m,
    ytd: this.hYtd,
    '1a': this.h1y,
    tutto: this.hAll,
  };

  /** Starts loading a period's history (once). */
  select(p: StatsPeriod): void {
    if (!this.wanted().has(p)) this.wanted.update((s) => new Set([...s, p]));
  }

  /** Retries a period whose history failed. */
  reload(p: StatsPeriod): void {
    this.byPeriod[p].reload();
  }

  private readonly runsRes = httpResource<MonthlyRunSummaryDto[]>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/monthly-runs`) : undefined;
  });
  private readonly budgetRes = httpResource<BudgetMonthDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/budget/${new Date().toISOString().slice(0, 7)}`) : undefined;
  });
  private readonly taxesRes = httpResource<TaxReportDto>(() => {
    const id = this.accountId();
    return id ? api(`/accounts/${id}/taxes`) : undefined;
  });

  /** Transactions of the last 12 months (all pages). */
  private readonly txRes = resource({
    params: () => this.accountId() ?? undefined,
    loader: async ({ params: id }) => {
      const from = monthsAgo(12);
      const items: TransactionDto[] = [];
      let before: string | null = null;
      for (let page = 0; page < 10; page++) {
        const res: TransactionPageDto = await this.client.get<TransactionPageDto>(`/accounts/${id}/transactions`, {
          from,
          limit: 200,
          before,
        });
        items.push(...res.items);
        if (!res.nextCursor) break;
        before = res.nextCursor;
      }
      // Reversed entries and their reversals cancel out.
      return items.filter((t) => !t.reversalOf && !t.reversedBy);
    },
  });

  private points(res: ReturnType<StatsApi['history']>): HistoryPointDto[] {
    return res.hasValue() ? res.value().points : EMPTY_HISTORY;
  }

  private readonly series = computed<Record<StatsPeriod, HistoryPointDto[]>>(() => ({
    '1m': this.points(this.h1m),
    '3m': this.points(this.h3m),
    ytd: this.points(this.hYtd),
    '1a': this.points(this.h1y),
    tutto: this.points(this.hAll),
  }));

  private readonly budget = computed(() => (this.budgetRes.hasValue() ? this.budgetRes.value() : null));
  private readonly taxes = computed(() => (this.taxesRes.hasValue() ? this.taxesRes.value() : null));
  private readonly transactions = computed(() => (this.txRes.hasValue() ? this.txRes.value() : []));

  /** Planned contribution over expected income, percent (`/budget/{month}`). */
  private readonly savingsRate = computed(() => {
    const b = this.budget();
    return b && b.expectedIncome > 0 && b.planMonthlyAmount ? (b.planMonthlyAmount / b.expectedIncome) * 100 : null;
  });

  period(p: StatsPeriod): StatsPeriodData {
    const res = this.byPeriod[p];
    const h = res.hasValue() ? res.value() : null;
    const pts = this.series()[p];
    // Gain, return and paid-in are the server's (`domain/performance.rs`), never recomputed here.
    const gain = h?.gain ?? 0;
    const pct = h?.returnPct ?? 0;
    const paidIn = h?.contributions ?? 0;
    const startValue = h?.startValue ?? 0;
    const start = pts[0]?.day;
    // The hero's % is on the starting value; the tile weighs every stretch of time equally (TWR), so new money in the
    // middle of the period doesn't inflate it. Over the whole history it is shown per year.
    const ret = !pts.length ? null : p === 'tutto' ? annualizedPct(pts) : twrPct(pts);
    const vol = volatilityPct(pts);
    const dd = maxDrawdown(pts);
    const savings = this.savingsRate();
    const kpis: [StatsKpi, StatsKpi, StatsKpi, StatsKpi] = [
      {
        icon: 'trending_up',
        label: p === 'tutto' ? 'Rendimento medio annuo' : 'Rendimento ponderato',
        value: pctText(ret === null ? null : Math.round(ret * 10) / 10, true),
        sub: p === 'tutto' && start ? `da ${monthLong(start)} ${start.slice(0, 4)}` : 'nel tempo, versamenti esclusi',
        valueTone: toneOf(ret),
      },
      { icon: 'ssid_chart', label: 'Volatilità', value: pctText(vol), sub: 'su base annua' },
      {
        icon: 'trending_down',
        label: 'Calo massimo',
        value: formatPercent(dd.pct),
        sub: dd.day ? (p === '1m' ? fullDay(dd.day) : monthYear(dd.day)) : 'nessun calo',
        valueTone: dd.pct < 0 ? 'error' : undefined,
      },
      {
        icon: 'savings',
        label: 'Tasso di risparmio',
        value: savings === null ? '—' : formatPercent(savings, { decimals: 0 }),
        sub: 'del reddito netto',
      },
    ];
    const since = start ? `dal ${formatDay(start, { year: p === 'tutto' ? 'always' : 'auto' })}` : '';
    return {
      title: STATS_PERIOD_TITLE[p],
      gain,
      pct,
      sub: startValue > 0 ? `Solo mercato · ${since} · su ${formatEuro(startValue)} iniziali` : `Solo mercato · ${since}`,
      paidLine: `Versati nel periodo ${formatEuro(paidIn, { signed: paidIn < 0 })}`,
      value: pts.map((x) => x.totalValue),
      paid: pts.map((x) => x.netContributions),
      ticks: axisTicks(pts, p),
      days: pts.map((x) => formatDay(x.day, { weekday: true })),
      loading: !res.hasValue() && !res.error(),
      error: !!res.error(),
      kpis,
    };
  }

  // ----- Versamenti mensili (monthly runs) -----
  private readonly runs = computed(() => (this.runsRes.hasValue() ? [...this.runsRes.value()].reverse() : []));

  readonly deposits = computed(() => {
    const runs = this.runs();
    const plan = runs.length ? runs[runs.length - 1].totalAmount : 0;
    // `underPlan` is the server's single definition of a month "sotto il piano" (same as the monthly plan's count).
    const under = runs.filter((r) => r.progress.underPlan);
    const bars: BarDatum[] = runs.map((r) => ({
      label: monthInitial(r.month),
      tooltip: `${formatMonth(r.month, { month: 'long', year: 'always' })}${under.includes(r) ? ' · sotto il piano' : ''}`,
      value: r.progress.done,
      color: under.includes(r) ? 'var(--mu-tertiary)' : undefined,
    }));
    const avg = runs.length ? runs.reduce((s, r) => s + r.progress.done, 0) / runs.length : 0;
    const names = under.map((r) => monthLong(r.month));
    // `completed` (every item done, none skipped) is the same definition as the monthly plan's
    const completed = runs.filter((r) => r.progress.completed).length;
    const done = `${completed} di ${runs.length} ${runs.length === 1 ? 'mese completato' : 'mesi completati'}`;
    const note = !runs.length
      ? 'Nessun mese registrato'
      : under.length === 0
        ? `${done} · tutti in linea con il piano`
        : `${done} · ${under.length} ${under.length === 1 ? 'mese' : 'mesi'} sotto il piano: ${names.join(', ')}`;
    return {
      bars,
      loading: !this.runsRes.hasValue() && !this.runsRes.error(),
      header: `media ${formatEuro(avg)} · piano ${formatEuro(plan)}`,
      note,
      ariaLabel: `Versamenti mensili: ${under.length ? `${names.join(', ')} sotto il piano` : 'tutti in linea'} di ${formatEuro(plan)}`,
    };
  });

  // ----- Rischio e rendimento (whole history; the period tiles above already show return, volatility and fall) -----
  readonly riskKpis = computed<StatsKpi[]>(() => {
    const pts = this.series().tutto;
    const start = pts[0]?.day;
    const cagr = annualizedPct(pts);
    const vol = volatilityPct(pts);
    const months = [...monthlyReturns(pts).entries()];
    const positive = months.filter(([, r]) => r > 0).length;
    const best = months.reduce<[string, number] | null>((b, m) => (!b || m[1] > b[1] ? m : b), null);
    const worst = months.reduce<[string, number] | null>((w, m) => (!w || m[1] < w[1] ? m : w), null);
    const sharpe = cagr !== null && vol ? cagr / vol : null;
    const since = start ? `da ${monthLong(start)} ${start.slice(0, 4)}` : '';
    return [
      {
        icon: '',
        label: 'Rendimento per rischio',
        value: sharpe === null ? '—' : formatNumber(sharpe, { decimals: 2 }),
        sub: `indice di Sharpe ${since}`.trim(),
      },
      {
        icon: '',
        label: 'Mesi positivi',
        value: months.length ? formatPercent((positive / months.length) * 100, { decimals: 0 }) : '—',
        sub: `${positive} su ${months.length}`,
      },
      {
        icon: '',
        label: 'Mese migliore',
        value: best ? formatPercent(best[1], { signed: true }) : '—',
        sub: best ? monthYear(best[0]) : '',
        valueTone: toneOf(best?.[1] ?? null),
      },
      {
        icon: '',
        label: 'Mese peggiore',
        value: worst ? formatPercent(worst[1], { signed: true }) : '—',
        sub: worst ? monthYear(worst[0]) : '',
        valueTone: toneOf(worst?.[1] ?? null),
      },
    ];
  });

  // ----- Rendimenti mensili -----
  /** Twelve tiles per year: months without data (before the first one, or still to come) are empty, never skipped. */
  readonly monthlyByYear = computed(() => {
    const returns = monthlyReturns(this.series().tutto);
    const years = new Set([...returns.keys()].map((m) => m.slice(0, 4)));
    const byYear = new Map<string, HeatTile[]>();
    for (const year of years) {
      byYear.set(
        year,
        Array.from({ length: 12 }, (_, i) => {
          const month = `${year}-${String(i + 1).padStart(2, '0')}`;
          const r = returns.get(month);
          return r === undefined
            ? { label: monthShort(month), value: Number.NaN, display: '—' }
            : { label: monthShort(month), value: Math.round(r * 10) / 10, display: heatText(r) };
        }),
      );
    }
    return byYear;
  });

  readonly yearOptions = computed(() =>
    [...this.monthlyByYear().keys()].sort((a, b) => b.localeCompare(a)).map((y) => ({ value: y, label: y })),
  );

  // ----- Dal lordo al netto (last 12 months) -----
  readonly grossToNet = computed(() => {
    const year = this.h1y.hasValue() ? this.h1y.value() : null;
    const taxes = this.taxes();
    const gain = year?.gain ?? 0;
    // TER and fees are already inside prices and cost basis: add them back to show the gain before costs.
    const ter = taxes?.fundCosts.amount ?? 0;
    const fees = this.transactions().reduce((s, t) => s + t.fees, 0);
    const stamp = taxes?.stampDuty.amount ?? 0;
    const realized = taxes?.realized.totalTax ?? 0;
    const gross = gain + ter + fees;
    const net = gross - ter - fees - stamp - realized;
    const costs = ter + fees + stamp + realized;
    const neg = (v: number) => formatEuro(-v);
    const items: BarListItem[] = [
      { label: 'Guadagno lordo', value: gross, valueLabel: formatEuro(gross, { signed: true }), tone: 'primary' },
      { label: 'Costi ETF (TER)', value: -ter, valueLabel: neg(ter) },
      { label: 'Commissioni broker', value: -fees, valueLabel: neg(fees) },
      { label: 'Imposta di bollo', value: -stamp, valueLabel: neg(stamp) },
      { label: 'Tasse realizzate', value: -realized, valueLabel: neg(realized) },
      {
        label: 'Guadagno netto',
        value: net,
        valueLabel: formatEuro(net, { signed: true }),
        color: net >= 0 ? 'var(--mu-success)' : 'var(--mu-error)',
        tone: net >= 0 ? 'success' : 'error',
      },
    ];
    const avgValue = year ? (year.startValue + year.endValue) / 2 : 0;
    const share = gross > 0 ? Math.round((costs / gross) * 100) : null;
    const pts = avgValue > 0 ? formatNumber((costs / avgValue) * 100, { decimals: 1 }) : null;
    const callout =
      share !== null && pts !== null
        ? `Costi e tasse si mangiano il ${share}% del guadagno: ${pts} punti di rendimento all'anno.`
        : `Costi e tasse degli ultimi 12 mesi: ${formatEuro(costs)}.`;
    return { items, callout };
  });

  // ----- Dividendi e interessi (last 12 months) -----
  readonly income = computed(() => {
    const tx = this.transactions();
    const dividends = tx.filter((t) => t.kind === 'dividend').reduce((s, t) => s + t.amount, 0);
    const interest = tx.filter((t) => t.kind === 'interest').reduce((s, t) => s + t.amount, 0);
    const holdings = this.portfolio.holdings();
    const securities = holdings.filter((h) => h.kind === 'security').reduce((s, h) => s + h.value, 0);
    const deposits = holdings.filter((h) => h.interestRate);
    const depositValue = deposits.reduce((s, h) => s + h.value, 0);
    const avgRate = depositValue > 0 ? deposits.reduce((s, h) => s + h.value * (h.interestRate ?? 0), 0) / depositValue : null;
    return {
      dividends: formatEuro(dividends),
      dividendsSub: securities > 0 ? `ultimi 12 mesi · ${formatPercent((dividends / securities) * 100)}` : 'ultimi 12 mesi',
      interest: formatEuro(interest),
      interestSub: avgRate !== null ? `lordi · ${formatPercent(avgRate)} medio` : 'lordi · ultimi 12 mesi',
    };
  });

  // ----- Chi ha fatto il rendimento: unrealized gains + income of the last 12 months, per category -----
  readonly contributions = computed<BarListItem[]>(() => {
    const byHolding = new Map<string, number>();
    for (const t of this.transactions()) {
      if (t.kind === 'dividend' || t.kind === 'interest') byHolding.set(t.holdingId, (byHolding.get(t.holdingId) ?? 0) + t.amount);
    }
    const byCategory = new Map<string, number>();
    for (const h of this.portfolio.holdings()) {
      const key = h.category?.key;
      if (!key) continue;
      byCategory.set(key, (byCategory.get(key) ?? 0) + (h.gain ?? 0) + (byHolding.get(h.id) ?? 0));
    }
    return this.portfolio
      .categories()
      .map((c) => ({ c, v: Math.round(byCategory.get(c.id) ?? 0) }))
      .sort((a, b) => b.v - a.v)
      .map(({ c, v }) => ({
        label: c.label,
        value: v,
        valueLabel: formatEuro(v, { signed: true }),
        color: v >= 0 ? c.color : undefined,
      }));
  });
}
