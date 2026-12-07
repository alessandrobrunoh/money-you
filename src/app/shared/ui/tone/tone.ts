import { Pipe, PipeTransform } from '@angular/core';

/**
 * Shared colour "tones" used by surface components (card, badge, callout, list item, avatar, …).
 *
 * Every tone resolves to four colour roles taken from the design tokens in `styles.scss`:
 * - `container`   – soft background (e.g. primary-container `#EADDFF`)
 * - `onContainer` – text/icon colour on `container` (e.g. `#21005D`)
 * - `strong`      – saturated accent of the tone (e.g. primary `#6750A4`), used for filled
 *                   backgrounds, icons on soft containers and coloured values
 * - `onStrong`    – text on `strong` (white)
 */
export type MuTone = 'neutral' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'inverse';

export interface MuToneRoles {
  container: string;
  onContainer: string;
  strong: string;
  onStrong: string;
}

export const MU_TONES: Record<MuTone, MuToneRoles> = {
  neutral: {
    container: 'var(--mu-surface-container-high)',
    onContainer: 'var(--mu-on-surface-variant)',
    strong: 'var(--mu-on-surface-variant)',
    onStrong: 'var(--mu-surface-container-lowest)',
  },
  primary: {
    container: 'var(--mu-primary-container)',
    onContainer: 'var(--mu-on-primary-container)',
    strong: 'var(--mu-primary)',
    onStrong: 'var(--mu-on-primary)',
  },
  secondary: {
    container: 'var(--mu-secondary-container)',
    onContainer: 'var(--mu-on-secondary-container)',
    strong: 'var(--mu-secondary)',
    onStrong: 'var(--mu-on-secondary)',
  },
  tertiary: {
    container: 'var(--mu-tertiary-container)',
    onContainer: 'var(--mu-on-tertiary-container)',
    strong: 'var(--mu-tertiary)',
    onStrong: 'var(--mu-on-tertiary)',
  },
  success: {
    container: 'var(--mu-success-container)',
    onContainer: 'var(--mu-on-success-container)',
    strong: 'var(--mu-success)',
    onStrong: 'var(--mu-on-success)',
  },
  warning: {
    container: 'var(--mu-warning-container)',
    onContainer: 'var(--mu-on-warning-container)',
    strong: 'var(--mu-warning)',
    onStrong: 'var(--mu-on-warning)',
  },
  error: {
    container: 'var(--mu-error-container)',
    onContainer: 'var(--mu-on-error-container)',
    strong: 'var(--mu-error)',
    onStrong: 'var(--mu-on-error)',
  },
  inverse: {
    container: 'var(--mu-inverse-surface)',
    onContainer: 'var(--mu-inverse-on-surface)',
    strong: 'var(--mu-inverse-surface)',
    onStrong: 'var(--mu-inverse-on-surface)',
  },
};

/** Text colour tones for values (amounts, deltas, supporting text). */
export type MuTextTone = 'default' | 'variant' | 'primary' | 'success' | 'warning' | 'error' | 'tertiary' | 'inherit';

export const MU_TEXT_TONES: Record<MuTextTone, string> = {
  default: 'var(--mu-on-surface)',
  variant: 'var(--mu-on-surface-variant)',
  primary: 'var(--mu-primary)',
  success: 'var(--mu-success)',
  warning: 'var(--mu-warning)',
  error: 'var(--mu-error)',
  tertiary: 'var(--mu-tertiary)',
  inherit: 'inherit',
};

/** `color-mix` helper: `soften('var(--mu-primary)', 20)` → 20% of the colour over transparent. */
export function soften(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

export interface SignToneOptions {
  /** Tone for zero / missing values. Default `variant` (neutral). */
  zero?: MuTextTone;
  /** Positive is bad (costs, taxes, drawdown size). */
  invert?: boolean;
}

/**
 * Text tone of a signed value under the tone rule: green only when it is really good, red only when really bad,
 * neutral at zero (a 0 % change is not a gain). Positive = good unless `invert`.
 *
 * @example
 * [valueTone]="signTone(monthDelta)"            // +12 → success, −3 → error, 0 → variant
 * [valueTone]="r.week | signTone"
 * [valueTone]="costDelta | signTone: { invert: true }"
 */
export function signTone(value: number | null | undefined, opts: SignToneOptions = {}): MuTextTone {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return opts.zero ?? 'variant';
  return value > 0 !== !!opts.invert ? 'success' : 'error';
}

/** `{{ x | signTone }}` / `| signTone: { invert: true }` — see `signTone()`. */
@Pipe({ name: 'signTone' })
export class SignTonePipe implements PipeTransform {
  transform(value: number | null | undefined, opts?: SignToneOptions): MuTextTone {
    return signTone(value, opts);
  }
}
