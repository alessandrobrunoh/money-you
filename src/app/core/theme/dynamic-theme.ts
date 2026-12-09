import {
  Blend,
  DynamicColor,
  DynamicScheme,
  Hct,
  QuantizerCelebi,
  Score,
  TonalPalette,
  Variant,
  argbFromHex,
  hexFromArgb,
} from '@material/material-color-utilities';
import { CONTRAST_LEVEL, ContrastLevel, ThemeContrast, ThemeVariant } from './theme-config';

/**
 * Material You colour generator (Google's `@material/material-color-utilities`, M3 2021 colour spec).
 *
 * From one seed colour it builds the full M3 scheme (light and dark, at a contrast level) and maps it onto every
 * `--mu-*` colour token of the app, including the app's own roles (success / warning, chart and category colours,
 * tints on tinted cards), which are harmonized with the seed or taken from the scheme's tonal palettes.
 *
 * Loaded lazily by `ThemeService` (the library is not in the initial bundle).
 */

/** Spec of the M3 colour algorithm. 2021 reproduces today's baseline palette exactly for the default seed. */
const SPEC = '2021' as const;

const VARIANT: Record<ThemeVariant, Variant> = {
  'tonal-spot': Variant.TONAL_SPOT,
  neutral: Variant.NEUTRAL,
  vibrant: Variant.VIBRANT,
  expressive: Variant.EXPRESSIVE,
  fidelity: Variant.FIDELITY,
};

/** Fixed design colours of the app's own roles, harmonized towards the seed (hue shifted at most 15°). */
const DESIGN = {
  success: argbFromHex('#2e6b30'),
  warning: argbFromHex('#8b5000'),
  amber: argbFromHex('#e8a33d'),
  gold: argbFromHex('#c9a227'),
} as const;

type SchemeRole =
  | 'primary' | 'onPrimary' | 'primaryContainer' | 'onPrimaryContainer'
  | 'primaryFixed' | 'primaryFixedDim' | 'onPrimaryFixed' | 'onPrimaryFixedVariant' | 'inversePrimary'
  | 'secondary' | 'onSecondary' | 'secondaryContainer' | 'onSecondaryContainer'
  | 'secondaryFixed' | 'secondaryFixedDim' | 'onSecondaryFixed' | 'onSecondaryFixedVariant'
  | 'tertiary' | 'onTertiary' | 'tertiaryContainer' | 'onTertiaryContainer'
  | 'tertiaryFixed' | 'tertiaryFixedDim' | 'onTertiaryFixed' | 'onTertiaryFixedVariant'
  | 'error' | 'onError' | 'errorContainer' | 'onErrorContainer'
  | 'background' | 'onBackground' | 'surface' | 'onSurface' | 'surfaceVariant' | 'onSurfaceVariant'
  | 'surfaceDim' | 'surfaceBright' | 'surfaceContainerLowest' | 'surfaceContainerLow' | 'surfaceContainer'
  | 'surfaceContainerHigh' | 'surfaceContainerHighest' | 'surfaceTint'
  | 'inverseSurface' | 'inverseOnSurface' | 'outline' | 'outlineVariant' | 'shadow';

/** Plain M3 roles: `--mu-<kebab-case role>`. */
const ROLES: readonly SchemeRole[] = [
  'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer',
  'primaryFixed', 'primaryFixedDim', 'onPrimaryFixed', 'onPrimaryFixedVariant', 'inversePrimary',
  'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
  'secondaryFixed', 'secondaryFixedDim', 'onSecondaryFixed', 'onSecondaryFixedVariant',
  'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer',
  'tertiaryFixed', 'tertiaryFixedDim', 'onTertiaryFixed', 'onTertiaryFixedVariant',
  'error', 'onError', 'errorContainer', 'onErrorContainer',
  'background', 'onBackground', 'surface', 'onSurface', 'surfaceVariant', 'onSurfaceVariant',
  'surfaceDim', 'surfaceBright', 'surfaceContainerLowest', 'surfaceContainerLow', 'surfaceContainer',
  'surfaceContainerHigh', 'surfaceContainerHighest', 'surfaceTint',
  'inverseSurface', 'inverseOnSurface', 'outline', 'outlineVariant', 'shadow',
];

/** Token name (without `--mu-`) → CSS colour. */
export type ThemeTokens = Record<string, string>;

function kebab(role: string): string {
  return role.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
}

/** `rgb(r g b / a%)` of an ARGB colour. */
function withAlpha(argb: number, percent: number): string {
  return `rgb(${(argb >> 16) & 255} ${(argb >> 8) & 255} ${argb & 255} / ${percent}%)`;
}

/**
 * The M3 dynamic scheme of a seed at an M3 contrast level.
 *
 * "Fedele" takes the FIDELITY palettes (the seed's own hue and chroma, a matching tertiary) but the Tonal spot tone
 * rules: plain FIDELITY puts the primary container at the seed's tone (often a mid tone), where the app's coloured
 * values on tinted hero cards (gains in green, losses in red) can't be readable.
 */
export function buildScheme(seed: string, variant: ThemeVariant, isDark: boolean, contrast: ContrastLevel): DynamicScheme {
  const sourceColorHct = Hct.fromInt(argbFromHex(seed));
  const contrastLevel = CONTRAST_LEVEL[contrast];
  if (variant !== 'fidelity') {
    return new DynamicScheme({ sourceColorHct, variant: VARIANT[variant], contrastLevel, isDark, specVersion: SPEC });
  }
  const f = new DynamicScheme({ sourceColorHct, variant: Variant.FIDELITY, contrastLevel, isDark, specVersion: SPEC });
  return new DynamicScheme({
    sourceColorHct,
    variant: Variant.TONAL_SPOT,
    contrastLevel,
    isDark,
    specVersion: SPEC,
    primaryPalette: f.primaryPalette,
    secondaryPalette: f.secondaryPalette,
    tertiaryPalette: f.tertiaryPalette,
    neutralPalette: f.neutralPalette,
    neutralVariantPalette: f.neutralVariantPalette,
    errorPalette: f.errorPalette,
  });
}

/**
 * Container-like roles always come from the standard-contrast scheme. M3's medium / high contrast turns containers
 * into mid or dark tones meant for `on-*-container` text only, while this app also puts body text, coloured values
 * and charts on tinted cards; keeping the containers light (dark in dark theme) and raising the contrast of the
 * foreground roles instead keeps every combination readable.
 */
const CONTAINER_ROLES = new Set<SchemeRole>([
  'primaryContainer', 'secondaryContainer', 'tertiaryContainer', 'errorContainer',
  'primaryFixed', 'primaryFixedDim', 'secondaryFixed', 'secondaryFixedDim', 'tertiaryFixed', 'tertiaryFixedDim',
  'background', 'surface', 'surfaceVariant', 'surfaceDim', 'surfaceBright', 'surfaceContainerLowest',
  'surfaceContainerLow', 'surfaceContainer', 'surfaceContainerHigh', 'surfaceContainerHighest',
  'inverseSurface', 'shadow',
]);

/** Text on a container: recomputed against the (standard) container for medium / high contrast. */
const ON_CONTAINER: readonly [on: SchemeRole, bg: SchemeRole, palette: 'primary' | 'secondary' | 'tertiary' | 'error' | 'neutral'][] = [
  ['onPrimaryContainer', 'primaryContainer', 'primary'],
  ['onSecondaryContainer', 'secondaryContainer', 'secondary'],
  ['onTertiaryContainer', 'tertiaryContainer', 'tertiary'],
  ['onErrorContainer', 'errorContainer', 'error'],
  ['onPrimaryFixed', 'primaryFixed', 'primary'],
  ['onPrimaryFixedVariant', 'primaryFixed', 'primary'],
  ['onSecondaryFixed', 'secondaryFixed', 'secondary'],
  ['onSecondaryFixedVariant', 'secondaryFixed', 'secondary'],
  ['onTertiaryFixed', 'tertiaryFixed', 'tertiary'],
  ['onTertiaryFixedVariant', 'tertiaryFixed', 'tertiary'],
  ['inverseOnSurface', 'inverseSurface', 'neutral'],
];

/** Contrast ratio asked of text on containers (M3 contrast curve of `on-*-container`: 4.5 · 7 · 11). */
const ON_CONTAINER_RATIO: Record<ContrastLevel, number> = { standard: 4.5, medium: 7, high: 11 };

/** Tone of `palette` that reads at `ratio` on `bg`. */
function onTone(palette: TonalPalette, bg: number, ratio: number): number {
  return palette.tone(DynamicColor.foregroundTone(Hct.fromInt(bg).tone, ratio));
}

/** A harmonized custom role ("custom colors" in Material Theme Builder) with `primary` tone rules on `base`'s surfaces. */
function customScheme(palette: TonalPalette, base: DynamicScheme): DynamicScheme {
  return new DynamicScheme({
    sourceColorHct: palette.keyColor,
    variant: Variant.TONAL_SPOT,
    contrastLevel: base.contrastLevel,
    isDark: base.isDark,
    specVersion: SPEC,
    primaryPalette: palette,
    secondaryPalette: base.secondaryPalette,
    tertiaryPalette: base.tertiaryPalette,
    neutralPalette: base.neutralPalette,
    neutralVariantPalette: base.neutralVariantPalette,
    errorPalette: base.errorPalette,
  });
}

function customRole(design: number, std: DynamicScheme, fg: DynamicScheme, level: ContrastLevel) {
  const palette = TonalPalette.fromInt(Blend.harmonize(design, std.sourceColorArgb));
  const s = customScheme(palette, std);
  const f = fg === std ? s : customScheme(palette, fg);
  return {
    color: f.primary,
    on: f.onPrimary,
    container: s.primaryContainer,
    onContainer: level === 'standard' ? s.onPrimaryContainer : onTone(palette, s.primaryContainer, ON_CONTAINER_RATIO[level]),
    palette,
  };
}

/** Every `--mu-*` colour token (name without `--mu-` → CSS colour) for a seed, style, scheme and contrast. */
export function themeTokens(seed: string, variant: ThemeVariant, isDark: boolean, contrast: ContrastLevel): ThemeTokens {
  const s = buildScheme(seed, variant, isDark, 'standard');
  const fg = contrast === 'standard' ? s : buildScheme(seed, variant, isDark, contrast);
  const t: ThemeTokens = {};
  for (const role of ROLES) t[kebab(role)] = hexFromArgb((CONTAINER_ROLES.has(role) ? s : fg)[role]);
  if (contrast !== 'standard') {
    const palettes = {
      primary: s.primaryPalette,
      secondary: s.secondaryPalette,
      tertiary: s.tertiaryPalette,
      error: s.errorPalette,
      neutral: s.neutralPalette,
    };
    for (const [on, bg, palette] of ON_CONTAINER) {
      t[kebab(on)] = hexFromArgb(onTone(palettes[palette], s[bg], ON_CONTAINER_RATIO[contrast]));
    }
  }
  const hex = (argb: number) => hexFromArgb(argb);
  const dark = isDark;

  // App roles harmonized with the seed.
  const success = customRole(DESIGN.success, s, fg, contrast);
  const warning = customRole(DESIGN.warning, s, fg, contrast);
  const amber = TonalPalette.fromInt(Blend.harmonize(DESIGN.amber, s.sourceColorArgb));
  const gold = TonalPalette.fromInt(Blend.harmonize(DESIGN.gold, s.sourceColorArgb));
  Object.assign(t, {
    success: hex(success.color),
    'on-success': hex(success.on),
    'success-container': hex(success.container),
    'on-success-container': hex(success.onContainer),
    'success-light': hex(success.palette.tone(dark ? 45 : 80)),
    warning: hex(warning.color),
    'on-warning': hex(warning.on),
    'warning-container': hex(warning.container),
    'on-warning-container': hex(warning.onContainer),
    amber: hex(amber.tone(dark ? 77 : 73)),
    gold: hex(gold.tone(dark ? 75 : 68)),
  });

  // Chart and category colours from the scheme's tonal palettes (same tones as the baseline design).
  const primaryLight = hex(s.primaryPalette.tone(dark ? 55 : 70));
  const neutralChart = hex(s.secondaryPalette.tone(dark ? 65 : 60));
  Object.assign(t, {
    'primary-light': primaryLight,
    'neutral-chart': neutralChart,
    'cat-cash': primaryLight,
    'cat-etf': t['primary'],
    'cat-thematic': dark ? hex(s.tertiaryPalette.tone(70)) : t['tertiary'],
    'cat-crypto': t['amber'],
    'cat-trading': neutralChart,
  });

  // Overlays: scrim, and tracks / glass on tinted cards.
  Object.assign(t, {
    scrim: withAlpha(s.scrim, dark ? 50 : 32),
    'tint-track': dark ? withAlpha(s.onSurface, 16) : t['surface-container-lowest'],
    'tint-glass': dark ? withAlpha(s.onSurface, 10) : withAlpha(s.surfaceContainerLowest, 60),
  });
  return t;
}

export interface ThemeCssOptions {
  seed: string;
  variant: ThemeVariant;
  contrast: ThemeContrast;
}

export interface GeneratedTheme {
  /** Stylesheet with the light, dark (and, for contrast `system`, high-contrast) token sets. */
  css: string;
  /** `theme-color` (browser chrome) per scheme: the surface colour at the standard contrast setting. */
  meta: { light: string; dark: string };
}

function block(selector: string, tokens: ThemeTokens): string {
  let body = '';
  for (const [k, v] of Object.entries(tokens)) body += `--mu-${k}:${v};`;
  return `${selector}{${body}}`;
}

/**
 * The stylesheet for an appearance. Selectors mirror `styles.scss` with one more type selector (`html:root`), so the
 * generated tokens win over the static ones whatever the stylesheet order.
 */
export function generateTheme({ seed, variant, contrast }: ThemeCssOptions): GeneratedTheme {
  const sets = (level: ContrastLevel) => {
    const lt = themeTokens(seed, variant, false, level);
    const dt = themeTokens(seed, variant, true, level);
    return {
      lt,
      dt,
      rules: [
        block('html:root', lt),
        `@media (prefers-color-scheme: dark){${block("html:root:not([data-theme='light'])", dt)}}`,
        block("html:root[data-theme='dark']", dt),
      ],
    };
  };
  const main = sets(contrast === 'system' ? 'standard' : contrast);
  const parts = main.rules;
  if (contrast === 'system') parts.push(`@media (prefers-contrast: more){${sets('high').rules.join('')}}`);
  // Surfaces don't depend on the contrast level (see CONTAINER_ROLES).
  return { css: parts.join('\n'), meta: { light: main.lt['surface'], dark: main.dt['surface'] } };
}

/** A few colours of a scheme, for swatches and style previews. */
export interface SchemePreview {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  secondaryContainer: string;
  tertiary: string;
  tertiaryContainer: string;
  surface: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  onSurface: string;
  /** Android-style swatch: primary, secondary and tertiary at tone 80 (same in light and dark). */
  swatch: [string, string, string];
}

export function schemePreview(seed: string, variant: ThemeVariant, isDark: boolean, contrast: ContrastLevel): SchemePreview {
  const t = themeTokens(seed, variant, isDark, contrast);
  return {
    primary: t['primary'],
    onPrimary: t['on-primary'],
    primaryContainer: t['primary-container'],
    secondaryContainer: t['secondary-container'],
    tertiary: t['tertiary'],
    tertiaryContainer: t['tertiary-container'],
    surface: t['surface'],
    surfaceContainer: t['surface-container'],
    surfaceContainerHigh: t['surface-container-high'],
    onSurface: t['on-surface'],
    swatch: seedSwatch(seed, variant),
  };
}

/** Android-style swatch of a seed: primary, secondary and tertiary palettes at tone 80. Cheap: palettes only. */
export function seedSwatch(seed: string, variant: ThemeVariant): [string, string, string] {
  const s = buildScheme(seed, variant, false, 'standard');
  return [hexFromArgb(s.primaryPalette.tone(80)), hexFromArgb(s.secondaryPalette.tone(80)), hexFromArgb(s.tertiaryPalette.tone(80))];
}

/**
 * Seed candidates from image pixels (opaque ARGB), best first, as Android does with the wallpaper: Celebi quantizer
 * (128 clusters) + M3 scoring, which drops greys and near-duplicates. Empty when nothing is colourful enough.
 */
export function seedsFromPixels(pixels: number[], count = 4): string[] {
  const clusters = QuantizerCelebi.quantize(pixels, 128);
  return Score.score(clusters, { desired: count, fallbackColorARGB: 0, filter: true })
    .filter((c) => c !== 0)
    .map((c) => hexFromArgb(c));
}
