/** 1.4 password strength meter: a tiny, dependency-free estimator (mock, not zxcvbn). */

export type StrengthLevel = 0 | 1 | 2 | 3 | 4;

export interface PasswordStrength {
  readonly level: StrengthLevel;
  /** "Debole", "Media", "Buona", "Forte". Empty when nothing is typed. */
  readonly label: string;
  /** 0…100, drives the wavy meter. */
  readonly value: number;
  /** CSS colour (token) for the meter and the label. */
  readonly color: string;
}

const LEVELS: readonly Omit<PasswordStrength, 'level'>[] = [
  { label: '', value: 0, color: 'var(--mu-outline)' },
  { label: 'Debole', value: 25, color: 'var(--mu-error)' },
  { label: 'Media', value: 50, color: 'var(--mu-warning)' },
  { label: 'Buona', value: 75, color: 'var(--mu-primary)' },
  { label: 'Forte', value: 100, color: 'var(--mu-success)' },
];

const COMMON = /^(password|qwerty|123456|abc123|letmein|admin|ciao|money)/i;

export function passwordStrength(pwd: string): PasswordStrength {
  if (!pwd) return { level: 0, ...LEVELS[0] };

  let score = 0;
  if (pwd.length >= 8) score++;
  if (pwd.length >= 12) score++;
  if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) score++;
  if (/\d/.test(pwd)) score++;
  if (/[^A-Za-z0-9]/.test(pwd)) score++;
  if (COMMON.test(pwd) || /^(.)\1+$/.test(pwd)) score = 0;

  // 0–1 → Debole, 2 → Media, 3–4 → Buona, 5 → Forte
  const level: StrengthLevel = pwd.length < 8 || score <= 1 ? 1 : score === 2 ? 2 : score <= 4 ? 3 : 4;
  return { level, ...LEVELS[level] };
}
