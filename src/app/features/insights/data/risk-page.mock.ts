import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** Portfolio risk score (2.4 hero gauge). */
export interface RiskScore {
  value: number;
  max: number;
  level: string;
  /** Range of the profile chosen by the user. */
  profile: { from: number; to: number };
  summary: string;
}

/** A user rule: `current` compared with `limit` (`min` = at least, `max` = at most). */
export interface RiskRule {
  id: string;
  title: string;
  /** Supporting line ("6,2 mesi coperti", "ora 6,3% · +1,3 pt"). */
  detail: string;
  kind: 'min' | 'max';
  current: number;
  limit: number;
  /** Optional screen that explains the rule (e.g. the category detail). */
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

export const RISK_SCORE: RiskScore = {
  value: 5.2,
  max: 10,
  level: 'Moderato',
  profile: { from: 4, to: 6 },
  summary: "In linea con il profilo che hai scelto (4–6). La crypto spinge verso l'alto.",
};

export const RISK_RULES: RiskRule[] = [
  { id: 'emergency', title: 'Fondo emergenza ≥ 6 mesi', detail: '6,2 mesi coperti', kind: 'min', current: 6.2, limit: 6 },
  { id: 'crypto', title: 'Crypto ≤ 5% del totale', detail: 'ora 6,3% · +1,3 pt', kind: 'max', current: 6.3, limit: 5, link: '/home/allocation/crypto' },
  { id: 'single', title: 'Singolo asset ≤ 50%', detail: 'FTSE All-World 41,6%', kind: 'max', current: 41.6, limit: 50 },
  { id: 'thematic', title: 'Tematici ≤ 15%', detail: 'ora 12,8%', kind: 'max', current: 12.8, limit: 15 },
];

export const RISK_EXPOSURE: RiskExposure[] = [
  { label: 'Azioni', pct: 60.4, color: 'var(--mu-primary)' },
  { label: 'Liquidità', pct: 37.5, color: 'var(--mu-cat-cash)' },
  { label: 'Crypto', pct: 6.3, color: 'var(--mu-cat-crypto)' },
  { label: 'Dollaro USA', pct: 38, color: 'var(--mu-tertiary)' },
];

export const STRESS_SCENARIOS: StressScenario[] = [
  { title: 'Azioni −30%', detail: 'come marzo 2020', icon: 'trending_down', shape: 'cookie', loss: 1508 },
  { title: 'Crypto −60%', detail: 'come il 2022', icon: 'currency_bitcoin', shape: 'square', loss: 472 },
  { title: 'Crisi 2008 simulata', detail: 'azioni −50%, crypto −80%', icon: 'crisis_alert', shape: 'circle', loss: 3145 },
  { title: 'Perdi il lavoro', detail: 'spese coperte da liquidità', icon: 'work', shape: 'flower', outcome: '6,2 mesi' },
];

export const RISK_GOALS_NOTE =
  'Gli obiettivi “Giappone 2027” e “MacBook Pro” non sono toccati dagli scenari: sono finanziati da liquidità.';

export const RISK_INFO =
  'Il punteggio va da 0 (tutto in liquidità) a 10 (tutto in asset molto volatili). Tiene conto di pesi, volatilità storica e concentrazione.';
