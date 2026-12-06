import { MuTone } from '../../../shared/ui/tone/tone';
import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/* ───────────── 8.1 Cambia conto ───────────── */

/** Leading visual of an account row in the switcher sheet. */
export interface SwitcherVisual {
  shape: ShapeName;
  tone: MuTone;
  /** Initials avatar (filled) when set, otherwise `icon` on a tonal shape. */
  avatar?: boolean;
  icon?: string;
}

export interface SwitcherGroup {
  label: string;
  accountIds: string[];
  /** Show the balance on the right (only for the user's own accounts). */
  showValue: boolean;
}

export const SWITCHER_GROUPS: SwitcherGroup[] = [
  { label: 'I MIEI CONTI', accountIds: ['personale', 'prova'], showValue: true },
  { label: 'CONDIVISI', accountIds: ['cointestato', 'ethan'], showValue: false },
];

export const SWITCHER_VISUALS: Record<string, SwitcherVisual> = {
  personale: { shape: 'cookie', tone: 'primary', avatar: true },
  prova: { shape: 'gem', tone: 'neutral', icon: 'science' },
  cointestato: { shape: 'clover', tone: 'secondary', icon: 'group' },
  ethan: { shape: 'flower', tone: 'success', icon: 'child_care' },
  mamma: { shape: 'circle', tone: 'tertiary', avatar: true },
  carol: { shape: 'leaf', tone: 'warning', avatar: true },
};

/* ───────────── 8.2 Famiglia ───────────── */

/** How each account is presented in the family view (avatar colour on the dark donut palette). */
export interface FamilyRow {
  accountId: string;
  title: string;
  subtitle: string;
  initials: string;
  shape: ShapeName;
  /** Avatar + donut slice colour. */
  color: string;
  /** Route opened by the row (none = read-only row). */
  link?: string;
}

export const FAMILY_ROWS: FamilyRow[] = [
  { accountId: 'personale', title: 'Papà', subtitle: 'Personale', initials: 'P', shape: 'cookie', color: 'var(--mu-primary-fixed-dim)', link: '/home' },
  { accountId: 'cointestato', title: 'Cointestato', subtitle: 'Papà e Mamma', initials: 'C', shape: 'square', color: 'var(--mu-primary-light)', link: '/accounts/cointestato/members' },
  { accountId: 'mamma', title: 'Mamma', subtitle: 'Personale · sola lettura', initials: 'M', shape: 'circle', color: 'var(--mu-tertiary-container)' },
  { accountId: 'ethan', title: 'Conto Ethan', subtitle: 'Tutore: tu', initials: 'E', shape: 'gem', color: 'var(--mu-success-light)', link: '/accounts/child/ethan' },
  { accountId: 'carol', title: 'Conto Carol', subtitle: 'Figlia', initials: 'C', shape: 'leaf', color: 'var(--mu-warning-container)', link: '/accounts/child/carol' },
];

/** Strong colour per person (owners bar, legend). */
export const PERSON_COLORS: Record<string, string> = {
  papa: 'var(--mu-primary)',
  mamma: 'var(--mu-tertiary)',
  ethan: 'var(--mu-success)',
  carol: 'var(--mu-warning)',
};

export const FAMILY_HERO = {
  caption: '4 conti · 3 persone',
  ytdDelta: 1920,
  ytdPct: 6.9,
};

export interface SharedGoal {
  name: string;
  /** Percent reached; for goals in the goals store it is read from there. */
  pct: number;
  color: string;
  goalId?: string;
}

export const SHARED_GOALS: SharedGoal[] = [
  { name: 'Giappone 2027', pct: 62, color: 'var(--mu-primary)', goalId: 'giappone-2027' },
  { name: 'Università Ethan', pct: 18, color: 'var(--mu-success)' },
  { name: 'Anticipo casa', pct: 41, color: 'var(--mu-tertiary)' },
];

/* ───────────── 8.3 Nuovo conto ───────────── */

export type AccountType = 'personal' | 'joint' | 'child' | 'readonly' | 'sandbox';

export interface AccountTypeOption {
  value: AccountType;
  headline: string;
  description: string;
  icon: string;
  shape: ShapeName;
  tone: MuTone;
  /** Label of the continue button for this type. */
  cta: string;
  /** Where "Continua" goes. */
  next: string;
}

export const ACCOUNT_TYPES: AccountTypeOption[] = [
  { value: 'personal', headline: 'Solo per me', description: 'Il tuo patrimonio personale', icon: 'person', shape: 'cookie', tone: 'secondary', cta: 'Crea conto', next: '/home' },
  { value: 'joint', headline: 'Cointestato', description: 'Con il partner, quote e permessi', icon: 'group', shape: 'clover', tone: 'primary', cta: 'Continua · invita Mamma', next: '/accounts/cointestato/invite' },
  { value: 'child', headline: 'Per un figlio', description: 'Tu gestisci, passa a lui a 18 anni', icon: 'child_care', shape: 'flower', tone: 'success', cta: 'Continua · dati del figlio', next: '/accounts/child/ethan' },
  { value: 'readonly', headline: 'Condiviso in lettura', description: 'Per commercialista o familiari', icon: 'visibility', shape: 'gem', tone: 'warning', cta: 'Continua · invita', next: '/accounts/cointestato/invite' },
  { value: 'sandbox', headline: 'Conto di prova', description: 'Simula senza soldi veri', icon: 'science', shape: 'leaf', tone: 'neutral', cta: 'Crea conto di prova', next: '/home' },
];

/* ───────────── 8.4 Membri e permessi ───────────── */

export interface Member {
  id: string;
  name: string;
  initials: string;
  shape: ShapeName;
  tone: MuTone;
  filled: boolean;
  role: string;
  /** Share or access note under the role ("50%", "fino al 30 giu"). */
  note: string;
}

export interface Permission {
  id: string;
  icon: string;
  headline: string;
  supporting?: string;
  enabled: boolean;
}

export interface AccountMembers {
  accountId: string;
  title: string;
  members: Member[];
  invite?: { email: string; expires: string };
  /** Whose permissions are listed ("Mamma"). */
  subjectName: string;
  permissions: Permission[];
  shares: { name: string; pct: number; color: string }[];
}

export const ACCOUNT_MEMBERS: Record<string, AccountMembers> = {
  cointestato: {
    accountId: 'cointestato',
    title: 'Cointestato',
    members: [
      { id: 'papa', name: 'Papà (tu)', initials: 'P', shape: 'cookie', tone: 'primary', filled: true, role: 'Proprietario', note: '50%' },
      { id: 'mamma', name: 'Mamma', initials: 'M', shape: 'flower', tone: 'tertiary', filled: true, role: 'Co-titolare', note: '50%' },
      { id: 'commercialista', name: 'Commercialista', initials: 'C', shape: 'gem', tone: 'neutral', filled: false, role: 'Sola lettura', note: 'fino al 30 giu' },
    ],
    invite: { email: 'mamma@email.it', expires: 'scade tra 5 giorni' },
    subjectName: 'Mamma',
    permissions: [
      { id: 'balance', icon: 'visibility', headline: 'Vedere il saldo', enabled: true },
      { id: 'deposit', icon: 'add_card', headline: 'Versare e comprare', enabled: true },
      { id: 'withdraw', icon: 'sell', headline: 'Vendere e prelevare', supporting: 'Oltre € 500 serve la tua conferma', enabled: true },
      { id: 'agent', icon: 'stars', headline: "Usare l'agente AI", supporting: 'Le proposte arrivano a entrambi', enabled: true },
      { id: 'plan', icon: 'tune', headline: 'Modificare target e piano', enabled: false },
      { id: 'personal', icon: 'lock', headline: 'Vedere i tuoi conti personali', enabled: false },
    ],
    shares: [
      { name: 'Papà', pct: 50, color: 'var(--mu-primary)' },
      { name: 'Mamma', pct: 50, color: 'var(--mu-tertiary)' },
    ],
  },
};

/* ───────────── 8.5 Invita ───────────── */

export type InviteRole = 'co-owner' | 'depositor' | 'readonly' | 'tutor';

export const INVITE_ROLES: { value: InviteRole; icon: string; headline: string; description: string }[] = [
  { value: 'co-owner', icon: 'handshake', headline: 'Co-titolare', description: 'Stessi poteri, quote condivise' },
  { value: 'depositor', icon: 'add_card', headline: 'Può versare', description: 'Aggiunge soldi, non preleva' },
  { value: 'readonly', icon: 'visibility', headline: 'Sola lettura', description: 'Vede saldi e report' },
  { value: 'tutor', icon: 'shield_person', headline: 'Tutore', description: 'Gestisce per un minore' },
];

export type InviteExpiry = 'never' | '30d' | 'fiscal';

/* ───────────── 8.6 Conto figlio ───────────── */

export interface ChildContributor {
  name: string;
  detail: string;
  amount: number;
  /** Initials avatar or icon. */
  initials?: string;
  icon?: string;
  shape: ShapeName;
  tone: MuTone;
}

export interface ChildAccount {
  id: string;
  name: string;
  tutors: string;
  age: number;
  yearDelta: number;
  ageNote: string;
  goal: { label: string; target: number; estimate: string; pct: number };
  projection: { base: number[]; estimate: number[]; labels: string[] };
  /** Equity share per year until 18 (first = this year). */
  equityPath: number[];
  contributors: ChildContributor[];
  rules: { icon: string; headline: string; detail: string }[];
}

export const CHILD_ACCOUNTS: Record<string, ChildAccount> = {
  ethan: {
    id: 'ethan',
    name: 'Conto Ethan',
    tutors: 'Tutori: tu e Mamma',
    age: 6,
    yearDelta: 410,
    ageNote: '6 anni · 12 alla maggiore età',
    goal: { label: 'A 18 anni · ott 2038', target: 25000, estimate: 'Stima € 27.900 con PAC € 100/mese', pct: 18 },
    projection: {
      base: [3150, 4310, 5857, 7404, 8951, 11271, 13205, 15524, 18231, 21325, 24419, 27900],
      estimate: [3150, 4117, 5470, 7017, 8564, 10691, 12624, 14751, 17264, 20165, 23258, 26739],
      labels: ['oggi', '2032', '2038'],
    },
    equityPath: [85, 82, 77, 74, 69, 64, 57, 51, 44, 39, 33, 28],
    contributors: [
      { name: 'Tu e Mamma', detail: 'PAC mensile', amount: 1200, initials: 'P', shape: 'cookie', tone: 'primary' },
      { name: 'Nonna Carla', detail: 'Regalo di compleanno', amount: 300, icon: 'cake', shape: 'flower', tone: 'tertiary' },
      { name: 'Zio Marco', detail: 'Tramite link regalo', amount: 150, icon: 'redeem', shape: 'gem', tone: 'warning' },
    ],
    rules: [
      { icon: 'draw', headline: 'Due firme per i prelievi', detail: 'Ogni prelievo dal conto di Ethan richiede la conferma di entrambi i tutori.' },
      { icon: 'visibility', headline: 'Ethan vede il conto da 14 anni', detail: 'Da ottobre 2034 Ethan potrà vedere saldo e versamenti, senza poter fare operazioni.' },
      { icon: 'cake', headline: 'Passaggio automatico a 18 anni', detail: 'A ottobre 2038 il conto passa a Ethan; i tutori ricevono un avviso 3 mesi prima.' },
    ],
  },
  carol: {
    id: 'carol',
    name: 'Conto Carol',
    tutors: 'Tutori: tu e Mamma',
    age: 3,
    yearDelta: 240,
    ageNote: '3 anni · 15 alla maggiore età',
    goal: { label: 'A 18 anni · mar 2041', target: 25000, estimate: 'Stima € 24.300 con PAC € 60/mese', pct: 5 },
    projection: {
      base: [1240, 2300, 3600, 5000, 6500, 8300, 10200, 12400, 14900, 17800, 20900, 24300],
      estimate: [1240, 2150, 3300, 4600, 6000, 7700, 9500, 11500, 13900, 16600, 19500, 22700],
      labels: ['oggi', '2033', '2041'],
    },
    equityPath: [90, 88, 85, 82, 78, 74, 69, 63, 56, 49, 41, 33],
    contributors: [
      { name: 'Tu e Mamma', detail: 'PAC mensile', amount: 720, initials: 'P', shape: 'cookie', tone: 'primary' },
      { name: 'Nonna Carla', detail: 'Regalo di Natale', amount: 200, icon: 'redeem', shape: 'flower', tone: 'tertiary' },
    ],
    rules: [
      { icon: 'draw', headline: 'Due firme per i prelievi', detail: 'Ogni prelievo dal conto di Carol richiede la conferma di entrambi i tutori.' },
      { icon: 'visibility', headline: 'Carol vede il conto da 14 anni', detail: 'Da marzo 2037 Carol potrà vedere saldo e versamenti, senza poter fare operazioni.' },
      { icon: 'cake', headline: 'Passaggio automatico a 18 anni', detail: 'A marzo 2041 il conto passa a Carol; i tutori ricevono un avviso 3 mesi prima.' },
    ],
  },
};
