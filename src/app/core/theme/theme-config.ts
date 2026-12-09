/**
 * Appearance options shared by `ThemeService`, the colour generator (`dynamic-theme.ts`) and the Aspetto screen.
 * No dependency on the colour library, so the app shell can load it eagerly.
 */

/** Appearance chosen on this device: follow the system, or force light or dark. */
export type ThemePreference = 'system' | 'light' | 'dark';

/** Material You scheme variant ("Stile"): how the seed colour is spread over the palettes. */
export type ThemeVariant = 'tonal-spot' | 'neutral' | 'vibrant' | 'expressive' | 'fidelity';

/** M3 contrast level actually rendered. */
export type ContrastLevel = 'standard' | 'medium' | 'high';

/** Contrast setting: `system` = standard, or high while the device asks for more contrast (`prefers-contrast: more`). */
export type ThemeContrast = 'system' | ContrastLevel;

/** Where the seed colour comes from. */
export type ColorSource = 'default' | 'preset' | 'custom' | 'image';

/** Seed ("source") colour of the dynamic scheme. */
export interface ThemeColor {
  source: ColorSource;
  /** `#rrggbb`. */
  seed: string;
}

/** Everything the Aspetto screen sets, apart from light / dark. Stored per device. */
export interface Appearance {
  color: ThemeColor;
  variant: ThemeVariant;
  contrast: ThemeContrast;
  /** Colours extracted from the last photo the person picked (`#rrggbb`, best first), kept to pick again. */
  imageColors: string[];
}

/** Today's baseline purple: the seed of the "Predefinito" palette and of the static tokens in `styles.scss`. */
export const DEFAULT_SEED = '#6750a4';

export const DEFAULT_APPEARANCE: Appearance = {
  color: { source: 'default', seed: DEFAULT_SEED },
  variant: 'tonal-spot',
  contrast: 'system',
  imageColors: [],
};

/** `localStorage` keys. `mu-theme` and `mu-theme-css` are also read by the inline script in `index.html`. */
export const THEME_STORAGE_KEY = 'mu-theme';
export const APPEARANCE_STORAGE_KEY = 'mu-appearance';
export const THEME_CSS_STORAGE_KEY = 'mu-theme-css';
/** Bump when the generated token set changes: the boot script ignores a cache with another version. */
export const THEME_CSS_VERSION = 1;
/** `id` of the `<style>` that carries the generated tokens (created by the boot script or by `ThemeService`). */
export const THEME_STYLE_ID = 'mu-dynamic-theme';

export const THEME_OPTIONS: readonly { value: ThemePreference; label: string; icon: string }[] = [
  { value: 'system', label: 'Sistema', icon: 'brightness_auto' },
  { value: 'light', label: 'Chiaro', icon: 'light_mode' },
  { value: 'dark', label: 'Scuro', icon: 'dark_mode' },
];

/**
 * Curated seeds offered next to "Predefinito", ordered around the HCT hue wheel (≈ 270, 208, 146, 104, 73, 39, 7, 328;
 * the default purple is 299) so every swatch looks different once Tonal spot has softened it.
 */
export const PRESET_SEEDS: readonly { seed: string; label: string }[] = [
  { seed: '#2f6fed', label: 'Blu' },
  { seed: '#00838f', label: 'Ottanio' },
  { seed: '#2e7d32', label: 'Verde' },
  { seed: '#827717', label: 'Oliva' },
  { seed: '#f9a825', label: 'Ambra' },
  { seed: '#e65100', label: 'Arancio' },
  { seed: '#d81b60', label: 'Rosa' },
  { seed: '#9c27b0', label: 'Orchidea' },
];

export const VARIANT_OPTIONS: readonly { value: ThemeVariant; label: string; description: string }[] = [
  { value: 'tonal-spot', label: 'Tonal spot', description: 'Equilibrato, colori tenui' },
  { value: 'neutral', label: 'Neutro', description: 'Quasi grigio, un tocco di colore' },
  { value: 'vibrant', label: 'Vivace', description: 'Colori pieni e saturi' },
  { value: 'expressive', label: 'Espressivo', description: 'Tinte accostate in modo inatteso' },
  { value: 'fidelity', label: 'Fedele', description: 'Il più vicino al colore scelto' },
];

export const CONTRAST_OPTIONS: readonly { value: ThemeContrast; label: string }[] = [
  { value: 'system', label: 'Sistema' },
  { value: 'standard', label: 'Standard' },
  { value: 'medium', label: 'Medio' },
  { value: 'high', label: 'Alto' },
];

/** M3 contrast level for each setting (`DynamicScheme.contrastLevel`, −1…1). */
export const CONTRAST_LEVEL: Record<ContrastLevel, number> = { standard: 0, medium: 0.5, high: 1 };

const HEX = /^#[0-9a-f]{6}$/;
const VARIANTS = new Set<string>(VARIANT_OPTIONS.map((v) => v.value));
const CONTRASTS = new Set<string>(CONTRAST_OPTIONS.map((c) => c.value));
const SOURCES = new Set<string>(['default', 'preset', 'custom', 'image']);

/** Lower-case `#rrggbb`, or `null` when `value` is not a 6-digit hex colour. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return HEX.test(v) ? v : null;
}

/** Parses stored appearance JSON, falling back field by field to the defaults (old or hand-edited storage). */
export function parseAppearance(raw: string | null): Appearance {
  if (!raw) return DEFAULT_APPEARANCE;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof Appearance, unknown>>;
    const color = (v.color ?? {}) as Partial<Record<keyof ThemeColor, unknown>>;
    const seed = normalizeHex(color.seed);
    const source = typeof color.source === 'string' && SOURCES.has(color.source) ? (color.source as ColorSource) : null;
    return {
      color: seed && source && source !== 'default' ? { source, seed } : DEFAULT_APPEARANCE.color,
      variant: typeof v.variant === 'string' && VARIANTS.has(v.variant) ? (v.variant as ThemeVariant) : 'tonal-spot',
      contrast: typeof v.contrast === 'string' && CONTRASTS.has(v.contrast) ? (v.contrast as ThemeContrast) : 'system',
      imageColors: Array.isArray(v.imageColors)
        ? v.imageColors.map(normalizeHex).filter((c): c is string => c !== null).slice(0, 4)
        : [],
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

/** Italian name of a seed choice: "Predefinito", "Blu", "Dalla tua foto", "Personalizzato". */
export function colorLabel(color: ThemeColor): string {
  if (color.source === 'default') return 'Predefinito';
  if (color.source === 'image') return 'Dalla tua foto';
  if (color.source === 'preset') return PRESET_SEEDS.find((p) => p.seed === color.seed)?.label ?? 'Personalizzato';
  return 'Personalizzato';
}

/** One-line summary for a settings row: "Predefinito · Tonal spot", "Blu · Vivace · contrasto alto". */
export function appearanceSummary(a: Appearance): string {
  const variant = VARIANT_OPTIONS.find((v) => v.value === a.variant)?.label ?? '';
  const contrast = CONTRAST_OPTIONS.find((c) => c.value === a.contrast)?.label.toLowerCase();
  return `${colorLabel(a.color)} · ${variant}${a.contrast === 'system' ? '' : ` · contrasto ${contrast}`}`;
}

/** True when nothing differs from the out-of-the-box look (photo colours don't count: they are only offered). */
export function isDefaultAppearance(a: Appearance): boolean {
  return a.color.source === 'default' && a.variant === 'tonal-spot' && a.contrast === 'system';
}
