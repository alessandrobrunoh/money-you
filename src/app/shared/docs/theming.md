# Theming — Material You dynamic colour

Every colour in the app is a `--mu-*` CSS custom property. Since round 3 they are **generated at runtime** from one
seed colour with Google's [`@material/material-color-utilities`](https://github.com/material-foundation/material-color-utilities)
(M3 colour spec 2021), so the whole UI — components, charts, category colours, browser chrome — follows the colour the
person picks in **Impostazioni → Aspetto** (`/settings/appearance`, also from the profile sheet).

Rules for screens and components don't change: **use tokens only**, never hex, `white`, `black` or `rgb(…)`.
A hard-coded colour stays purple when everything else turns blue. For a transparent version of a token use
`soften(token, pct)` from `ui/tone/tone.ts` (a `color-mix(…)` over transparent).

Paths below are relative to `src/app/core/theme/`.

## Files

| File | What | Loaded |
| --- | --- | --- |
| `theme-config.ts` | Types, options (`PRESET_SEEDS`, `VARIANT_OPTIONS`, `CONTRAST_OPTIONS`, `THEME_OPTIONS`), storage keys, `parseAppearance`, `colorLabel`, `appearanceSummary` | eager (no library) |
| `theme.ts` | `ThemeService` (re-exports `theme-config`) | eager, created by the app shell |
| `dynamic-theme.ts` | The generator: `buildScheme`, `themeTokens`, `generateTheme`, `schemePreview`, `seedSwatch`, `seedsFromPixels` | **lazy** chunk |
| `image-colors.ts` | `colorsFromImage(file)`: photo → canvas → seeds | lazy (Aspetto screen) |

## ThemeService

```ts
protected readonly theme = inject(ThemeService);

theme.preference()      // 'system' | 'light' | 'dark'           set(p)
theme.scheme()          // 'light' | 'dark' shown now (canvas / chart code that can't read CSS tokens)
theme.appearance()      // { color: { source, seed }, variant, contrast, imageColors }
theme.contrastLevel()   // 'standard' | 'medium' | 'high' rendered now
theme.isDefault()       // Predefinito + Tonal spot + contrast Sistema

theme.setColor({ source: 'preset', seed: '#2f6fed' });   // source: 'default' | 'preset' | 'custom' | 'image'
theme.setVariant('vibrant');      // 'tonal-spot' | 'neutral' | 'vibrant' | 'expressive' | 'fidelity'
theme.setContrast('high');        // 'system' | 'standard' | 'medium' | 'high'
theme.setImageColors(['#…']);     // seeds extracted from a photo, kept on offer
theme.resetAppearance();
await theme.loadGenerator();      // the lazy generator module, e.g. for previews
```

Everything is stored **per device** in `localStorage` (try/catch: private mode just forgets on close):

| Key | Content |
| --- | --- |
| `mu-theme` | `light` / `dark` (absent = system) |
| `mu-appearance` | JSON `Appearance` (absent = default) |
| `mu-theme-css` | JSON `{ v, css, light, dark }`: the generated stylesheet and `theme-color` per scheme |

### How it reaches the page

1. `ThemeService` runs `generateTheme({ seed, variant, contrast })` and writes the CSS into
   `<style id="mu-dynamic-theme">` in `<head>`: the light tokens on `html:root`, the dark ones under
   `prefers-color-scheme: dark` / `[data-theme='dark']` (same selectors as `styles.scss`, plus `html` so they win
   whatever the stylesheet order). With contrast **Sistema** it adds a high-contrast set under
   `@media (prefers-contrast: more)`, so no JavaScript is needed when the OS setting changes.
2. Light / dark is still `<html data-theme>`; the `theme-color` metas get the generated `surface` colour.
3. The same CSS is cached in `mu-theme-css`. The inline script in `index.html` injects it (and the metas) **before
   Angular boots**, so a reload never flashes the default purple. Bump `THEME_CSS_VERSION` (and the `c.v === 1` check
   in `index.html`) if the token set changes.
4. Without any cache (first visit) the static tokens in `styles.scss` apply. They are the generated scheme of the
   default seed (`themeTokens(DEFAULT_SEED, 'tonal-spot', isDark, 'standard')`), so the first paint already matches.

## Token map

Plain M3 roles: `--mu-<role>` in kebab case, for light and dark.

| Group | Tokens |
| --- | --- |
| Primary | `primary`, `on-primary`, `primary-container`, `on-primary-container`, `primary-fixed`, `primary-fixed-dim`, `on-primary-fixed`, `on-primary-fixed-variant`, `inverse-primary` |
| Secondary / tertiary | same set with `secondary-*` / `tertiary-*` (no inverse) |
| Error | `error`, `on-error`, `error-container`, `on-error-container` |
| Surfaces | `background`, `on-background`, `surface`, `on-surface`, `surface-variant`, `on-surface-variant`, `surface-dim`, `surface-bright`, `surface-container-lowest` · `-low` · (plain) · `-high` · `-highest`, `surface-tint`, `inverse-surface`, `inverse-on-surface` |
| Lines / overlays | `outline`, `outline-variant`, `shadow`, `scrim` (scrim at 32 % light / 50 % dark) |

App roles (not in M3), all derived from the scheme so nothing stays on the old purple:

| Token | Derivation |
| --- | --- |
| `success`, `on-success`, `success-container`, `on-success-container` | design green `#2e6b30` harmonized with the seed (`Blend.harmonize`), then the M3 primary tone rules (incl. contrast level) on the scheme's surfaces |
| `warning`, `on-warning`, `warning-container`, `on-warning-container` | design orange `#8b5000`, same way |
| `success-light` | success palette tone 80 (45 dark) |
| `amber`, `gold` | `#e8a33d` / `#c9a227` harmonized, tone 73 / 68 (77 / 75 dark) |
| `primary-light` | primary palette tone 70 (55 dark) |
| `neutral-chart` | secondary palette tone 60 (65 dark) |
| `cat-etf` · `cat-cash` · `cat-thematic` · `cat-crypto` · `cat-trading` | primary · primary-light · tertiary (tertiary 70 dark) · amber · neutral-chart |
| `tint-track`, `tint-glass` | light: surface-container-lowest, and the same at 60 %; dark: on-surface at 16 % / 10 % |

Elevation shadows stay black (`--mu-elevation-*`), as in M3.

Adding a token: add it to `themeTokens()` in `dynamic-theme.ts`, add the default-seed values to both blocks in
`styles.scss`, and bump `THEME_CSS_VERSION`.

## Styles and contrast

| Stile (UI) | `Variant` | Character |
| --- | --- | --- |
| Tonal spot (default) | `TONAL_SPOT` | calm, the Android default |
| Neutro | `NEUTRAL` | almost grey |
| Vivace | `VIBRANT` | saturated primary |
| Espressivo | `EXPRESSIVE` | hues rotated away from the seed |
| Fedele | `FIDELITY` palettes, Tonal spot tones | the seed's exact hue and chroma |

Two deliberate departures from stock M3, both because this app puts body text, coloured values (gains in green, losses
in red) and charts directly on tinted cards (`primary-container` heroes and so on), not only `on-*-container` text:

- **Fedele** uses the FIDELITY palettes with the Tonal spot tone rules. Plain FIDELITY puts the primary container at
  the seed's own tone (often a mid tone), where no coloured text can reach 4.5:1.
- **Contrast** (Standard `0`, Medio `0.5`, Alto `1` = `DynamicScheme.contrastLevel`) raises the foreground roles only
  (`primary`, `on-*`, `on-surface(-variant)`, `outline`, `error`, success / warning …) from the M3 scheme at that level;
  containers and surfaces keep their standard tones, and `on-*-container` / `on-*-fixed` / `inverse-on-surface` are
  re-solved against them at 7:1 (Medio) or 11:1 (Alto). Stock M3 would turn the containers into mid / dark tones.
  "Sistema" = standard, or Alto while `prefers-contrast: more`.

Checked with a script (`themeTokens()` for 6 seeds × 5 styles × 3 contrasts × light / dark, 75 pairs each): every text
pair — `on-X` on `X`, `on-surface(-variant)` and `primary` / `tertiary` / `error` / `success` / `warning` on every
surface container, and `on-surface` / `primary` / `success` / `error` on the primary, secondary and tertiary containers
— is ≥ 4.5:1 (lowest 4.95), `outline` on `surface` ≥ 3:1. Average ratio: 8.2 standard, 10.6 Medio, 13.2 Alto.

## Seed from a photo

Browsers can't read the OS wallpaper. `colorsFromImage(file)` draws the photo at ≤ 128 px on a canvas, quantizes it
with `QuantizerCelebi` (128 clusters) and ranks the clusters with M3 `Score` (drops greys, keeps distinct hues). The
Aspetto screen offers the top 4 and stores them in `appearance.imageColors`; the photo itself is never stored.

## Checking a screen

- Pick a strong seed (e.g. Verde or Arancio) in Aspetto, then look at the screen in Chiaro and Scuro: anything still
  purple is a hard-coded colour.
- DevTools → Rendering → emulate `prefers-color-scheme` and `prefers-contrast: more`.
