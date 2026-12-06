/**
 * 1.2 "Il tuo piano": the agent turns a pasted, messy list ("FTSE All-World 440 € 44%") into
 * plan groups. Pure functions + the mockup's example list, no Angular. `OnboardingApi.saveSetup` turns the lines
 * into the first budget month and a draft plan.
 */

export type PlanCategory = 'budget' | 'savings' | 'etf' | 'thematic' | 'crypto' | 'other';

export interface PlanCategoryMeta {
  /** Supporting text in the list row ("ETF"). */
  readonly label: string;
  /** Plural noun used when several lines collapse into one row ("4 ETF tematici"). */
  readonly plural: string;
  readonly icon: string;
  /** CSS colour (token) used for the list icon and the donut slice. */
  readonly color: string;
}

export const PLAN_CATEGORIES: Readonly<Record<PlanCategory, PlanCategoryMeta>> = {
  budget: { label: 'Budget', plural: 'voci di spesa', icon: 'shopping_cart', color: 'var(--mu-inverse-surface)' },
  savings: { label: 'Risparmio', plural: 'conti risparmio', icon: 'savings', color: 'var(--mu-cat-cash)' },
  etf: { label: 'ETF', plural: 'ETF', icon: 'public', color: 'var(--mu-cat-etf)' },
  thematic: { label: 'ETF', plural: 'ETF tematici', icon: 'layers', color: 'var(--mu-cat-thematic)' },
  crypto: { label: 'Crypto', plural: 'crypto', icon: 'currency_bitcoin', color: 'var(--mu-cat-crypto)' },
  other: { label: 'Altro', plural: 'altre voci', icon: 'show_chart', color: 'var(--mu-cat-trading)' },
};

/** One recognised line of the pasted list. */
export interface PlanLine {
  readonly name: string;
  readonly category: PlanCategory;
  /** Monthly amount in euro, when written. */
  readonly amount: number | null;
  /** Share of the monthly plan in %, when written. */
  readonly percent: number | null;
}

/** One row of the recognised list (a single line, or several lines of the same category). */
export interface PlanGroup {
  readonly id: string;
  readonly title: string;
  readonly category: PlanCategory;
  /** Number of pasted lines in the group ("voci"). */
  readonly count: number;
  readonly amount: number | null;
  readonly percent: number | null;
}

/** The example list shown in the mockup (12 lines → 6 rows). */
export const SAMPLE_PLAN_TEXT = [
  'Spese variabili 200 €',
  'Risparmio Revolut 180 € 18%',
  'FTSE All-World 440 € 44%',
  'Clean energy 30 € 3%',
  'Semiconduttori 30 € 3%',
  'Robotica e AI 30 € 3%',
  'Cybersecurity 30 € 3%',
  'BTC 20 € 2%',
  'ETH 10 € 1%',
  'SOL 5 € 0,5%',
  'Altre crypto 5 € 0,5%',
  'Trading 20 € 2%',
].join('\n');

const KEYWORDS: readonly (readonly [PlanCategory, RegExp])[] = [
  ['crypto', /\b(btc|bitcoin|eth|ether|ethereum|sol|solana|crypto|cripto|xrp|ada|doge)\b/i],
  ['thematic', /(tematic|clean|energy|semicond|robot|\bai\b|cyber|water|acqua|health|sanit|biotech|uranium)/i],
  ['etf', /(\betf\b|ftse|msci|s&p|sp500|all[- ]?world|vanguard|ishares|xtrackers|stoxx|nasdaq|\b(vwce|vwrl|swda|eimi|csspx|vuaa|sxr8|xdwd|agg[hg])\b)/i],
  ['savings', /(risparm|deposit|conto|saving|liquidit|emergenz|cash)/i],
  ['budget', /(spes|budget|affitto|bollett|mutuo|casa|cibo|spesa)/i],
];

function categorize(name: string): PlanCategory {
  for (const [category, re] of KEYWORDS) {
    if (re.test(name)) return category;
  }
  return 'other';
}

const toNumber = (s: string): number => Number(s.replace(/\./g, '').replace(',', '.'));

/** Parses one line: "FTSE All-World 440 € 44%" → { name, amount: 440, percent: 44 }. */
export function parsePlanLine(raw: string): PlanLine | null {
  let text = raw.replace(/^[\s•\-*·\d]+[.)]\s+/, '').trim();
  if (!text) return null;

  let percent: number | null = null;
  const pct = text.match(/(\d+(?:[.,]\d+)?)\s*%/);
  if (pct) {
    percent = toNumber(pct[1]);
    text = text.replace(pct[0], ' ');
  }

  let amount: number | null = null;
  const eur = text.match(/€\s*(\d[\d.]*(?:,\d+)?)|(\d[\d.]*(?:,\d+)?)\s*(?:€|eur\b|euro\b)/i);
  if (eur) {
    amount = toNumber(eur[1] ?? eur[2]);
    text = text.replace(eur[0], ' ');
  }

  const trimmed = text.replace(/[:;|=,–—-]+\s*$/g, '').replace(/\s{2,}/g, ' ').trim();
  if (!trimmed || (percent === null && amount === null)) return null;
  const name = trimmed.charAt(0).toLocaleUpperCase('it') + trimmed.slice(1);

  return { name, category: categorize(name), amount, percent };
}

/** Groups parsed lines by category, keeping the order of first appearance. */
export function groupPlanLines(lines: readonly PlanLine[]): PlanGroup[] {
  const byCategory = new Map<PlanCategory, PlanLine[]>();
  for (const line of lines) {
    const list = byCategory.get(line.category) ?? [];
    list.push(line);
    byCategory.set(line.category, list);
  }
  const sum = (values: (number | null)[]): number | null =>
    values.some((v) => v !== null) ? values.reduce<number>((a, v) => a + (v ?? 0), 0) : null;

  return [...byCategory.entries()].map(([category, list]) => ({
    id: category,
    category,
    count: list.length,
    title: list.length === 1 ? list[0].name : `${list.length} ${PLAN_CATEGORIES[category].plural}`,
    amount: sum(list.map((l) => l.amount)),
    percent: sum(list.map((l) => l.percent)),
  }));
}

/**
 * Monthly total the list describes, or `null` when it cannot become a plan: lines with only a % are a share of the
 * total, so at least one euro amount is needed and the %-only lines must leave room for it (below 100%).
 */
export function planMonthlyTotal(lines: readonly PlanLine[]): number | null {
  const amounts = lines.reduce((a, l) => a + (l.amount ?? 0), 0);
  const pctOnly = lines.reduce((a, l) => a + (l.amount === null ? (l.percent ?? 0) : 0), 0);
  if (amounts <= 0 || pctOnly >= 100) return null;
  return Math.ceil((amounts / (1 - pctOnly / 100)) * 100) / 100;
}

/** Every recognised line of a pasted list, in order. */
export function parsePlanLines(text: string): PlanLine[] {
  return text
    .split(/\r?\n|;/)
    .map(parsePlanLine)
    .filter((l): l is PlanLine => l !== null);
}

export function parsePlanText(text: string): PlanGroup[] {
  return groupPlanLines(parsePlanLines(text));
}

/**
 * Donut weights: rows with a % use it; rows with only an amount (budget) share what is left
 * of 100%, in proportion to their amount.
 */
export function planShares(groups: readonly PlanGroup[]): number[] {
  const pctTotal = groups.reduce((a, g) => a + (g.percent ?? 0), 0);
  const rest = Math.max(0, 100 - pctTotal);
  const amountOnly = groups.filter((g) => g.percent === null);
  const amountTotal = amountOnly.reduce((a, g) => a + (g.amount ?? 0), 0);
  return groups.map((g) => {
    if (g.percent !== null) return g.percent;
    if (!amountTotal) return rest / Math.max(1, amountOnly.length);
    return (rest * (g.amount ?? 0)) / amountTotal;
  });
}
