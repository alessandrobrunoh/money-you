import { formatEuro, formatPercent } from '../../../shared/format';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { GOAL_TONE_COLOR } from './goal-format';
import { Goal, GoalAdvice, GoalScenario, GoalTone } from './goal.model';
import { YearMonth, addMonths, longMonth, monthOf, monthsBetween, parseMonth, shortMonth } from './goal-plan';
import { CoherenceWarningDto, ContributionDto, GoalDto, GoalStatusDto } from './goals.dto';

/**
 * DTO → view model for goals. Status, colours, texts and chart series are presentation derived from the API's
 * projection (`domain/projection.rs`); the "what if" scenarios reuse the same formula (monthly compounding, the
 * contribution at the start of each month) because the API returns only the base projection.
 */

/** The API stores only the icon; each icon keeps the shape it had in the mockups. */
const ICON_SHAPE: Record<string, ShapeName> = {
  health_and_safety: 'cookie',
  flight: 'flower',
  laptop_mac: 'square',
  beach_access: 'gem',
  home: 'square',
  directions_car: 'cookie',
  school: 'gem',
  redeem: 'leaf',
  child_care: 'leaf',
};
const FALLBACK_SHAPES: ShapeName[] = ['flower', 'square', 'cookie', 'gem', 'circle', 'leaf'];

export function goalShape(icon: string): ShapeName {
  const known = ICON_SHAPE[icon];
  if (known) return known;
  let hash = 0;
  for (const ch of icon) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK_SHAPES[hash % FALLBACK_SHAPES.length]!;
}

const STATUS_TONE: Record<GoalStatusDto, GoalTone> = {
  reached: 'success',
  on_track: 'primary',
  late: 'warning',
  long_term: 'secondary',
  no_deadline: 'primary',
  unfunded: 'warning',
};

/** Points of the 6.3 chart (shared x positions). */
const STEPS = 8;
const MAX_MONTHS = 1200;

/** "€ 180" */
const eur = (v: number) => formatEuro(v);
/** "6%", "2,25%" */
const pct = (v: number) => formatPercent(v, { decimals: Number.isInteger(v) ? 0 : 2 });
const months = (n: number) => (n === 1 ? '1 mese' : `${n} mesi`);

/** Value after `n` months with `monthly` paid at the start of each month (none during the first `skip`). */
function valueAt(saved: number, monthly: number, annualPct: number, n: number, skip = 0): number {
  const growth = 1 + annualPct / 100 / 12;
  let fv = saved;
  for (let i = 0; i < n; i++) fv = (fv + (i < skip ? 0 : monthly)) * growth;
  return fv;
}

/** Smallest `n` with value ≥ target, `null` when never within 100 years. */
function monthsToTarget(saved: number, target: number, monthly: number, annualPct: number, skip = 0): number | null {
  if (saved >= target) return 0;
  const growth = 1 + annualPct / 100 / 12;
  if (monthly <= 0 && (saved <= 0 || growth <= 1)) return null;
  let fv = saved;
  for (let n = 1; n <= MAX_MONTHS; n++) {
    fv = (fv + (n <= skip ? 0 : monthly)) * growth;
    if (fv >= target - 0.005) return n;
  }
  return null;
}

function series(dto: GoalDto, horizon: number, monthly: number, annualPct: number, skip = 0): number[] {
  return Array.from({ length: STEPS }, (_, i) => {
    const n = Math.round((horizon * i) / (STEPS - 1));
    return Math.round(Math.min(dto.targetAmount, valueAt(dto.savedAmount, monthly, annualPct, n, skip)));
  });
}

/** Cumulative balance over the contribution history, `STEPS` points from the first to the last contribution. */
function historySeries(dto: GoalDto, contributions: readonly ContributionDto[]): number[] {
  if (!contributions.length) return Array.from({ length: STEPS }, () => dto.savedAmount);
  const rows = [...contributions].sort((a, b) => a.day.localeCompare(b.day));
  const initial = dto.savedAmount - rows.reduce((sum, c) => sum + c.amount, 0);
  const first = new Date(rows[0]!.day).getTime();
  const last = new Date(rows[rows.length - 1]!.day).getTime();
  return Array.from({ length: STEPS }, (_, i) => {
    const t = first + ((last - first) * i) / (STEPS - 1);
    return Math.round(rows.reduce((sum, c) => (new Date(c.day).getTime() <= t ? sum + c.amount : sum), initial));
  });
}

function arrivalLabel(n: number | null, today: YearMonth, yearOnly: boolean): string {
  if (n === null) return 'mai';
  const at = addMonths(today, n);
  return yearOnly ? String(at.year) : shortMonth(at);
}

function statusLabel(dto: GoalDto, deadline: YearMonth | null, completion: YearMonth | null): string {
  const p = dto.projection;
  switch (p.status) {
    case 'reached':
      return 'Raggiunto';
    case 'on_track':
      return deadline ? `In linea · ${shortMonth(deadline)}` : 'In linea';
    case 'late':
      // `monthsLate` is how far the projected arrival falls after the deadline, not how late the goal is today.
      return completion ? `Oltre la scadenza · ${shortMonth(completion)}` : 'Oltre la scadenza';
    case 'long_term':
      return deadline ? `Lungo periodo · ${deadline.year}` : 'Lungo periodo';
    case 'no_deadline':
      return completion ? `Arrivo previsto · ${shortMonth(completion)}` : 'Senza scadenza';
    case 'unfunded':
      return 'Da finanziare';
  }
}

function deadlineNote(dto: GoalDto, deadline: YearMonth | null, today: YearMonth): string {
  if (dto.projection.status === 'reached') return 'raggiunto';
  if (!deadline) return '';
  const n = monthsBetween(today, deadline);
  if (n < 0) return 'scaduta';
  if (n === 0) return 'questo mese';
  return n < 24 ? months(n) : `${Math.round(n / 12)} anni`;
}

/**
 * "Finanziato da FTSE All-World (100 di 440 €/mese)": the share of the plan item makes clear that an item funding
 * several goals is split between them, not counted twice (G6).
 */
function fundingLine(dto: GoalDto): string {
  const only = dto.funding.length === 1 ? dto.funding[0]! : null;
  if (only && only.itemAmount !== null && only.monthlyAmount < only.itemAmount) {
    return `Finanziato da ${only.label} · ${eur(only.monthlyAmount)} di ${eur(only.itemAmount)}/mese`;
  }
  const labels = dto.funding.map((f) => f.label);
  if (!labels.length) return 'Nessuna fonte di finanziamento';
  const monthly = dto.projection.monthlyFunding;
  return monthly > 0 ? `Finanziato da ${labels.join(' · ')} · ${eur(monthly)}/mese` : `Finanziato da ${labels.join(' · ')}`;
}

function scenarios(dto: GoalDto, tone: GoalTone, today: YearMonth, contributions: readonly ContributionDto[]): GoalScenario[] {
  const p = dto.projection;
  const color = GOAL_TONE_COLOR[tone];
  if (p.status === 'reached') {
    const achieved = dto.achievedAt ? shortMonth(monthOf(new Date(dto.achievedAt))) : 'raggiunto';
    return [
      { label: 'Storico · versamenti reali', reachedBy: achieved, tone: 'success', color, values: historySeries(dto, contributions) },
    ];
  }

  const m = p.monthlyFunding;
  const r = dto.expectedReturnPct;
  const yearOnly = p.status === 'long_term';
  const horizon = Math.max(6, Math.min(600, Math.max(p.monthsToDeadline ?? 0, p.monthsToTarget ?? p.monthsToDeadline ?? 120)));

  const baseLabel =
    m <= 0
      ? 'Base · senza accantonamento'
      : r > 0
        ? dto.holdingPolicy === 'liquid'
          ? `Base · conto deposito ${pct(r)}`
          : `Base · rendimento ${pct(r)} annuo`
        : `Base · ${eur(m)}/mese${dto.funding.length === 1 ? ` da ${dto.funding[0]!.label}` : ''}`;
  const baseTone: GoalScenario['tone'] =
    p.status === 'late' || p.status === 'unfunded'
      ? 'error'
      : p.status === 'long_term' && p.onTrack === false
        ? 'warning'
        : 'success';
  const list: GoalScenario[] = [
    {
      label: baseLabel,
      reachedBy: arrivalLabel(p.monthsToTarget, today, yearOnly),
      tone: baseTone,
      color,
      values: series(dto, horizon, m, r),
    },
  ];

  const required = p.requiredMonthly ?? 0;
  if ((p.status === 'late' || p.status === 'unfunded') && required > m) {
    // The same amount the advice text asks for ("Ti servono € 288/mese"), not a rounder one.
    const alt = Math.ceil(required);
    list.push({
      label: `Se passi a ${eur(alt)}/mese`,
      reachedBy: arrivalLabel(monthsToTarget(dto.savedAmount, dto.targetAmount, alt, r), today, yearOnly),
      tone: 'warning',
      color: 'var(--mu-primary)',
      dashed: true,
      values: series(dto, horizon, alt, r),
    });
  } else if (p.status === 'long_term' && r > 2) {
    list.push({
      label: `Rendimento ${pct(r - 2)} annuo`,
      reachedBy: arrivalLabel(monthsToTarget(dto.savedAmount, dto.targetAmount, m, r - 2), today, yearOnly),
      tone: 'warning',
      color: 'var(--mu-tertiary)',
      dashed: true,
      values: series(dto, horizon, m, r - 2),
    });
  } else if (m > 0) {
    list.push({
      label: 'Se salti 3 versamenti',
      reachedBy: arrivalLabel(monthsToTarget(dto.savedAmount, dto.targetAmount, m, r, 3), today, yearOnly),
      tone: 'warning',
      color: 'var(--mu-tertiary)',
      dashed: true,
      values: series(dto, horizon, m, r, 3),
    });
  }
  return list;
}

function warningAdvice(w: CoherenceWarningDto): GoalAdvice {
  const excess = w.excess ?? 0;
  switch (w.code) {
    case 'no_active_plan':
      return {
        tone: 'warning',
        icon: 'warning',
        title: 'Nessun piano attivo',
        text: 'Il conto non ha un piano attivo: gli accantonamenti di questo obiettivo non hanno una voce che li finanzi.',
      };
    case 'funding_exceeds_plan':
      return {
        tone: 'warning',
        icon: 'warning',
        title: 'Obiettivi oltre il piano',
        text: `Gli obiettivi di questo conto prenotano ${eur(excess)}/mese in più di quanto mette da parte il piano attivo.`,
      };
    case 'funding_exceeds_item':
      return {
        tone: 'warning',
        icon: 'warning',
        title: 'Fonte oltre la voce del piano',
        text: `Gli obiettivi prenotano ${eur(excess)}/mese in più di quanto vale la voce del piano. Riduci l'accantonamento o scegli un'altra voce.`,
      };
    case 'saved_exceeds_wealth':
      return {
        tone: 'warning',
        icon: 'warning',
        title: 'Accantonato oltre il patrimonio',
        text:
          (w.excess !== null
            ? `Gli obiettivi di questo conto hanno messo da parte ${eur(excess)} più di quanto vale il conto. `
            : 'Gli obiettivi di questo conto hanno messo da parte più di quanto vale il conto. ') +
          'Ogni euro può avere un solo obiettivo: preleva da uno degli obiettivi.',
      };
    default:
      return {
        tone: 'warning',
        icon: 'warning',
        title: 'Fonte fuori dal piano',
        text: 'Una fonte non è più una voce del piano attivo: scegline una del piano in vigore.',
      };
  }
}

function advice(
  dto: GoalDto,
  deadline: YearMonth | null,
  completion: YearMonth | null,
  warnings: readonly CoherenceWarningDto[],
): GoalAdvice {
  const p = dto.projection;
  const m = p.monthlyFunding;
  const required = p.requiredMonthly !== null ? Math.ceil(p.requiredMonthly) : null;

  if (p.status === 'reached') {
    return dto.kind === 'emergency_fund'
      ? {
          tone: 'success',
          icon: 'verified',
          title: 'Obiettivo raggiunto',
          text: 'Il fondo è al completo. Tienilo su liquidità: se lo usi, l’agente ti propone un piano per ricostituirlo.',
        }
      : {
          tone: 'success',
          icon: 'verified',
          title: 'Obiettivo raggiunto',
          text: 'Hai messo da parte tutto l’importo. Puoi archiviarlo o alzare il traguardo.',
        };
  }
  const warning = warnings.find((w) => w.goalIds.includes(dto.id));
  if (warning) return warningAdvice(warning);

  if (p.status === 'unfunded') {
    return {
      tone: 'warning',
      icon: 'money_off',
      title: 'Nessun accantonamento',
      text:
        'Collega una voce del piano con un importo mensile: senza versamenti l’obiettivo non si muove.' +
        (required && deadline ? ` Ti servono ${eur(required)}/mese per arrivarci entro ${shortMonth(deadline)}.` : ''),
    };
  }
  if (p.status === 'late') {
    return {
      tone: 'warning',
      icon: 'schedule',
      title: p.monthsLate ? `Arrivi ${months(p.monthsLate)} dopo la scadenza` : 'Arrivi dopo la scadenza',
      text:
        (completion
          ? `Con ${eur(m)}/mese arrivi a ${longMonth(completion)}${deadline ? `, la scadenza è ${longMonth(deadline)}` : ''}.`
          : `Con ${eur(m)}/mese non arrivi al traguardo.`) +
        (required && deadline ? ` Ti servono ${eur(required)}/mese per arrivarci entro ${shortMonth(deadline)}.` : ''),
    };
  }
  if (p.status === 'long_term') {
    const years = Math.round((p.monthsToDeadline ?? 0) / 12);
    return {
      tone: 'primary',
      icon: 'stars',
      title: 'Orizzonte lungo: l’azionario lavora per te',
      text:
        `Mancano ${years} anni: puoi restare su ETF azionari globali. L’agente riduce il rischio gradualmente negli ultimi 5 anni.` +
        (p.onTrack === false && required ? ` Per arrivarci in tempo servono ${eur(required)}/mese.` : ''),
    };
  }
  if (p.status === 'no_deadline') {
    return {
      tone: 'secondary',
      icon: 'info',
      title: 'Senza scadenza',
      text: completion
        ? `Con ${eur(m)}/mese arrivi a ${longMonth(completion)}. Aggiungi una scadenza per sapere se sei in linea.`
        : 'Aggiungi una scadenza per sapere se sei in linea.',
    };
  }
  if (p.shortHorizon) {
    const lost = m > 0 && dto.savedAmount > 0 ? Math.max(1, Math.round((0.3 * dto.savedAmount) / m)) : 0;
    return {
      tone: 'warning',
      icon: 'warning',
      title: 'Orizzonte breve: niente asset volatili',
      text:
        'Mancano meno di 2 anni. Tieni questo obiettivo su liquidità o conto deposito' +
        (lost ? `: con un calo del 30% su un ETF azionario perderesti ${months(lost)} di risparmio.` : '.'),
    };
  }
  const early = deadline && completion ? monthsBetween(completion, deadline) : 0;
  return {
    tone: 'success',
    icon: 'verified',
    title: 'In linea con la scadenza',
    text: completion
      ? `Con ${eur(m)}/mese arrivi a ${longMonth(completion)}` +
        (early > 0 ? `, ${months(early)} prima della scadenza.` : ', proprio nel mese della scadenza.')
      : `Con ${eur(m)}/mese sei in linea con la scadenza.`,
  };
}

/** Builds the view model of a goal. `contributions` (6.3) feed the history line of reached goals. */
export function toGoal(
  dto: GoalDto,
  accountName: string,
  warnings: readonly CoherenceWarningDto[] = [],
  contributions: readonly ContributionDto[] = [],
): Goal {
  const today = monthOf();
  const p = dto.projection;
  const deadlineMonth = parseMonth(dto.deadline);
  const completion = parseMonth(p.projectedCompletion);
  const tone = STATUS_TONE[p.status];
  return {
    id: dto.id,
    accountId: dto.accountId,
    name: dto.name,
    description: deadlineMonth ? `${accountName} · entro ${longMonth(deadlineMonth)}` : accountName,
    icon: dto.icon,
    shape: goalShape(dto.icon),
    tone,
    saved: dto.savedAmount,
    target: dto.targetAmount,
    monthly: p.monthlyFunding,
    deadline: deadlineMonth ? (p.status === 'long_term' ? String(deadlineMonth.year) : shortMonth(deadlineMonth)) : 'Nessuna',
    deadlineMonth,
    deadlineNote: deadlineNote(dto, deadlineMonth, today),
    status: statusLabel(dto, deadlineMonth, completion),
    onTrack: p.status === 'reached' || p.status === 'on_track',
    sources: dto.funding.map((f) => f.label),
    fundingSources: dto.funding,
    funding: fundingLine(dto),
    account: accountName,
    scenarios: scenarios(dto, tone, today, contributions),
    advice: advice(dto, deadlineMonth, completion, warnings),
    dto,
  };
}
