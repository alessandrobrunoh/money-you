/**
 * Presentation config of the accounts & family screens (8.1–8.6): how API data is drawn (shapes, tones, colours,
 * labels). No data lives here: everything shown comes from the API.
 */
import { ApiError, errorMessage } from '../../../core/api/api-error';
import { AccountKindDto, Permission, Role } from '../../../core/api/models';
import { HistoryPointDto } from '../../../core/data/portfolio.models';
import { Account, Tone } from '../../../core/models/finance';
import { MuTone } from '../../../shared/ui/tone/tone';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';
import { InvitationRole } from './accounts.dto';

const TONES: readonly MuTone[] = ['primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'neutral'];

/** A colour token from the API (`primary`, `tertiary`…) as a component tone. */
export function toneOf(color: string | null | undefined): MuTone {
  return TONES.includes(color as MuTone) ? (color as MuTone) : 'neutral';
}

/** Strong colour of a person (owners bar, legends, share labels). */
export function strongColor(color: string | null | undefined): string {
  return `var(--mu-${toneOf(color) === 'neutral' ? 'secondary' : toneOf(color)})`;
}

/** Soft colour of an account on the dark family donut (avatar + slice), as in the mockup. */
export function donutColor(color: string | null | undefined): string {
  switch (toneOf(color)) {
    case 'primary':
      return 'var(--mu-primary-fixed-dim)';
    case 'secondary':
      return 'var(--mu-primary-light)';
    case 'tertiary':
      return 'var(--mu-tertiary-container)';
    case 'success':
      return 'var(--mu-success-light)';
    case 'warning':
      return 'var(--mu-warning-container)';
    case 'error':
      return 'var(--mu-error-container)';
    default:
      return 'var(--mu-surface-container-highest)';
  }
}

/** Shapes given in turn to people and child accounts, so neighbours never look the same. */
export const PERSON_SHAPES: readonly ShapeName[] = ['cookie', 'flower', 'gem', 'leaf', 'clover', 'circle'];
export const CHILD_SHAPES: readonly ShapeName[] = ['gem', 'leaf', 'flower'];

/* ───────────── 8.1 Cambia conto ───────────── */

/** Leading visual of an account row in the switcher sheet. */
export interface SwitcherVisual {
  shape: ShapeName;
  tone: MuTone;
  /** Initials avatar (filled) when set, otherwise `icon` on a tonal shape. */
  avatar?: boolean;
  icon?: string;
}

/** "Mine" = a personal account or a simulation the caller owns; everything else is shared with them. */
export function isOwnAccount(kind: AccountKindDto, role: Role): boolean {
  return role === 'owner' && (kind === 'personal' || kind === 'sandbox');
}

export function switcherVisual(account: Account, role: Role): SwitcherVisual {
  switch (account.kind) {
    case 'sandbox':
      return { shape: 'gem', tone: 'neutral', icon: 'science' };
    case 'joint':
      return { shape: 'clover', tone: 'secondary', icon: 'group' };
    case 'child':
      return { shape: 'flower', tone: 'success', icon: 'child_care' };
    default:
      return role === 'owner'
        ? { shape: 'cookie', tone: 'primary', avatar: true }
        : { shape: 'circle', tone: toneOf(account.tone as Tone), avatar: true };
  }
}

/* ───────────── 8.3 Nuovo conto ───────────── */

export type AccountType = 'personal' | 'joint' | 'child' | 'readonly' | 'sandbox';

export interface AccountTypeOption {
  value: AccountType;
  /** Account kind created by the API ("in lettura" is a personal account shared with a viewer invitation). */
  kind: AccountKindDto;
  headline: string;
  description: string;
  icon: string;
  shape: ShapeName;
  tone: MuTone;
  /** Label of the continue button for this type. */
  cta: string;
}

export const ACCOUNT_TYPES: AccountTypeOption[] = [
  { value: 'personal', kind: 'personal', headline: 'Solo per me', description: 'Il tuo patrimonio personale', icon: 'person', shape: 'cookie', tone: 'secondary', cta: 'Crea conto' },
  { value: 'joint', kind: 'joint', headline: 'Cointestato', description: 'Con il partner, quote e permessi', icon: 'group', shape: 'clover', tone: 'primary', cta: 'Continua · invita' },
  { value: 'child', kind: 'child', headline: 'Per un figlio', description: 'Tu gestisci, passa a lui a 18 anni', icon: 'child_care', shape: 'flower', tone: 'success', cta: 'Continua · dati del figlio' },
  { value: 'readonly', kind: 'personal', headline: 'Condiviso in lettura', description: 'Per commercialista o familiari', icon: 'visibility', shape: 'gem', tone: 'warning', cta: 'Continua · invita' },
  { value: 'sandbox', kind: 'sandbox', headline: 'Conto di prova', description: 'Simula senza soldi veri', icon: 'science', shape: 'leaf', tone: 'neutral', cta: 'Crea conto di prova' },
];

/* ───────────── 8.4 Membri e permessi ───────────── */

/** A switch of "Cosa può fare …", bound to one permission of the member's grant. */
export interface PermissionRow {
  id: Permission;
  icon: string;
  headline: string;
  supporting?: string;
}

export const PERMISSION_ROWS: PermissionRow[] = [
  { id: 'balance.view', icon: 'visibility', headline: 'Vedere il saldo' },
  { id: 'portfolio.write', icon: 'add_card', headline: 'Versare e comprare' },
  { id: 'agent.use', icon: 'stars', headline: "Usare l'agente AI", supporting: 'Le proposte arrivano a entrambi' },
  { id: 'plan.edit', icon: 'tune', headline: 'Modificare target e piano' },
];

/** Roles a grant can take on an account of `kind` (mirrors `assignable_roles` in the backend). */
export function assignableRoles(kind: AccountKindDto): Role[] {
  switch (kind) {
    case 'child':
      return ['guardian', 'viewer', 'beneficiary'];
    case 'joint':
      return ['co_owner', 'viewer'];
    default:
      return ['viewer'];
  }
}

export const ROLE_DESCRIPTION: Record<Role, string> = {
  owner: 'Ha creato il conto',
  co_owner: 'Stessi poteri, quote condivise',
  viewer: 'Vede saldi e report',
  guardian: 'Gestisce per un minore',
  beneficiary: 'Il conto è suo, lo vede senza operare',
};

/* ───────────── 8.5 Invita ───────────── */

export type InviteRole = 'co-owner' | 'depositor' | 'readonly' | 'tutor';

export interface InviteRoleOption {
  value: InviteRole;
  icon: string;
  headline: string;
  description: string;
  /** Grant role created on acceptance. */
  role: InvitationRole;
  /** "Può versare" is a viewer that may also record deposits and purchases. */
  overrides?: Partial<Record<Permission, boolean>>;
  /** Account kinds that accept this role (mirrors `invitable_roles` in the backend). */
  kinds: AccountKindDto[];
}

export const INVITE_ROLES: InviteRoleOption[] = [
  { value: 'co-owner', icon: 'handshake', headline: 'Co-titolare', description: 'Stessi poteri, quote condivise', role: 'co_owner', kinds: ['joint'] },
  { value: 'depositor', icon: 'add_card', headline: 'Può versare', description: 'Aggiunge soldi, non preleva', role: 'viewer', overrides: { 'portfolio.write': true }, kinds: ['personal', 'joint', 'child', 'sandbox'] },
  { value: 'readonly', icon: 'visibility', headline: 'Sola lettura', description: 'Vede saldi e report', role: 'viewer', kinds: ['personal', 'joint', 'child', 'sandbox'] },
  { value: 'tutor', icon: 'shield_person', headline: 'Tutore', description: 'Gestisce per un minore', role: 'guardian', kinds: ['child'] },
];

export type InviteExpiry = 'never' | '30d' | 'fiscal';

/** Italian label of an invitation's role (with the "Può versare" variant of viewer). */
export function invitationRoleLabel(role: InvitationRole, overrides: Partial<Record<Permission, boolean>>): string {
  if (role === 'viewer' && overrides['portfolio.write']) return 'Può versare';
  return INVITE_ROLES.find((r) => r.role === role && !r.overrides)?.headline ?? role;
}

/* ───────────── 8.7 Invito ricevuto ───────────── */

/** How an account kind is drawn on the invitation page (same looks as the 8.1 switcher). */
export const ACCOUNT_KIND_VISUAL: Record<AccountKindDto, { label: string; icon: string; shape: ShapeName; tone: MuTone }> = {
  personal: { label: 'Conto personale', icon: 'person', shape: 'cookie', tone: 'primary' },
  joint: { label: 'Conto cointestato', icon: 'group', shape: 'clover', tone: 'secondary' },
  child: { label: 'Conto figlio', icon: 'child_care', shape: 'flower', tone: 'success' },
  sandbox: { label: 'Conto di prova', icon: 'science', shape: 'gem', tone: 'neutral' },
};

/** What the invited role will be able to do, in one sentence. */
export const INVITATION_ROLE_NOTE: Record<InvitationRole, string> = {
  co_owner: 'Da co-titolare avrai gli stessi poteri di chi ti invita: quote e permessi si cambiano solo con la firma di tutti i titolari.',
  viewer: 'Vedrai saldi e report del conto, senza poter fare operazioni.',
  guardian: 'Da tutore gestirai il conto per il minore insieme agli altri tutori.',
};

/** Title and text for an invitation that can no longer be accepted. */
export function invitationClosed(status: string, inviter: string): { title: string; text: string } {
  switch (status) {
    case 'accepted':
      return { title: 'Invito già accettato', text: 'Questo invito è già stato usato: il conto è tra quelli di chi lo ha accettato.' };
    case 'declined':
      return { title: 'Invito rifiutato', text: `Questo invito è stato rifiutato. Se ti serve l'accesso, chiedi a ${inviter} di invitarti di nuovo.` };
    case 'revoked':
      return { title: 'Invito annullato', text: `${inviter} ha annullato l'invito. Se ti serve l'accesso, chiedine uno nuovo.` };
    default:
      return { title: 'Invito scaduto', text: `I link di invito valgono pochi giorni. Chiedi a ${inviter} di mandartene uno nuovo.` };
  }
}

/* ───────────── approvals & errors ───────────── */

/** What a multi-signature request is about ("doppia firma"). */
export function approvalTitle(action: string): string {
  switch (action) {
    case 'grant.restrict':
      return 'Modifica dei permessi';
    case 'shares.update':
      return 'Nuove quote';
    case 'account.close':
      return 'Chiusura del conto';
    case 'child_policy.update':
      return 'Nuove regole dei tutori';
    default:
      return 'Richiesta';
  }
}

/**
 * The backend answers conflicts with an English sentence; these are the ones the account screens can hit.
 * Everything else goes through the shared `errorMessage`.
 */
const CONFLICTS: [RegExp, string][] = [
  [/at least one holder/, 'Il conto deve avere almeno un titolare.'],
  [/owns a share/, 'Questa persona ha una quota del conto: cambia prima le quote.'],
  [/invitation for this email is already pending/, "C'è già un invito in attesa per questa email."],
  [/already has access/, 'Questa persona ha già accesso al conto.'],
  [/several holders/, 'Con più titolari le quote si cambiano dopo l\'invito.'],
  [/request for this change is already pending/, "C'è già una richiesta in attesa per questa modifica."],
  [/already decided/, 'Hai già risposto a questa richiesta.'],
  [/request (expired|is )/, 'La richiesta non è più in attesa.'],
  [/account is (closed|closing)/, 'Il conto è chiuso.'],
  [/you already have access/, 'Hai già accesso a questo conto.'],
  [/invitation is accepted/, 'Questo invito è già stato accettato.'],
  [/invitation is (declined|revoked|expired)/, 'Questo invito non è più valido.'],
  [/account is read-only/, 'Il conto è in sola lettura: non accetta nuovi membri.'],
];

export function accountErrorMessage(err: unknown): string {
  const e = ApiError.from(err);
  if (e.code === 'conflict') {
    const hit = CONFLICTS.find(([re]) => re.test(e.message));
    if (hit) return hit[1];
  }
  return errorMessage(e);
}

/* ───────────── history ───────────── */

/**
 * Market gain since 1 January (contributions excluded) from a 1-year monthly history (`range=1y`; the API has no
 * year-to-date range). The base is the last point before 1 January, or the first point of the series.
 */
export function yearToDate(points: HistoryPointDto[], year = new Date().getFullYear()): { gain: number; end: number } {
  const last = points[points.length - 1];
  if (!last || points.length < 2) return { gain: 0, end: last?.totalValue ?? 0 };
  const base = [...points].reverse().find((p) => p.day < `${year}-01-01`) ?? points[0]!;
  const gain = last.totalValue - last.netContributions - (base.totalValue - base.netContributions);
  return { gain, end: last.totalValue };
}

/* ───────────── dates ───────────── */

const monthYear = new Intl.DateTimeFormat('it-IT', { month: 'short', year: 'numeric' });
const dayMonth = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const monthYearLong = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });

/** "ott 2038". */
export function formatMonthYear(date: Date): string {
  return monthYear.format(date).replace('.', '');
}

/** "ottobre 2038". */
export function formatMonthYearLong(date: Date): string {
  return monthYearLong.format(date);
}

/** "30 giu". */
export function formatDayMonth(date: Date): string {
  return dayMonth.format(date).replace('.', '');
}

/** "scade tra 5 giorni" / "scade oggi" / "scade domani". */
export function expiresIn(iso: string, now = new Date()): string {
  const days = Math.ceil((new Date(iso).getTime() - now.getTime()) / 86_400_000);
  if (days <= 0) return 'scade oggi';
  if (days === 1) return 'scade domani';
  return `scade tra ${days} giorni`;
}

/** `YYYY-MM-DD` → local date (no timezone shift). */
export function parseDay(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1);
}

/** Adds `years` to a `YYYY-MM-DD` day. */
export function addYears(day: string, years: number): Date {
  const date = parseDay(day);
  date.setFullYear(date.getFullYear() + years);
  return date;
}
