import { DOCUMENT, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  APPEARANCE_STORAGE_KEY,
  Appearance,
  ContrastLevel,
  DEFAULT_APPEARANCE,
  THEME_CSS_STORAGE_KEY,
  THEME_CSS_VERSION,
  THEME_STORAGE_KEY,
  THEME_STYLE_ID,
  ThemeColor,
  ThemeContrast,
  ThemePreference,
  ThemeVariant,
  isDefaultAppearance,
  parseAppearance,
} from './theme-config';

export * from './theme-config';

type Generator = typeof import('./dynamic-theme');

/** `theme-color` of the default palette (surface), as in `index.html` and the manifest. */
const DEFAULT_THEME_COLOR = { light: '#fdf7ff', dark: '#141218' } as const;

/**
 * Appearance of the app on this device (not per account: two people sharing a phone see the same theme):
 * light / dark and the Material You colours (seed, style, contrast).
 *
 * - **Light / dark**: `system` removes `data-theme` from `<html>`, so the CSS follows `prefers-color-scheme`;
 *   `light` and `dark` set it and win over the system.
 * - **Colours**: the M3 scheme is generated from the seed (`dynamic-theme.ts`, loaded lazily) and written as a
 *   `<style id="mu-dynamic-theme">` that overrides the static `--mu-*` tokens of `styles.scss`, for light and dark at
 *   once (plus a high-contrast set under `prefers-contrast: more` when contrast is `system`). Changes apply live.
 * - The stylesheet and the `theme-color` values are cached in `localStorage` (`mu-theme-css`); the inline script in
 *   `index.html` injects them before the first paint, so there is no flash of the default purple.
 *
 * @example
 * protected readonly theme = inject(ThemeService);
 * <mu-button-group label="Tema" [options]="themeOptions" [value]="theme.preference()" (valueChange)="theme.set($event)" />
 * theme.setColor({ source: 'preset', seed: '#2f6fed' });
 * theme.setVariant('vibrant');
 * theme.scheme()   // 'light' | 'dark' actually shown now (for canvas or chart code that can't use CSS tokens)
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly darkMedia = this.document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
  private readonly contrastMedia = this.document.defaultView?.matchMedia?.('(prefers-contrast: more)');
  private readonly systemDark = signal(this.darkMedia?.matches ?? false);
  private readonly systemMoreContrast = signal(this.contrastMedia?.matches ?? false);

  /** Light / dark picked on this device. */
  readonly preference = signal<ThemePreference>(this.readPreference());
  /** The scheme on screen now. */
  readonly scheme = computed<'light' | 'dark'>(() => {
    const p = this.preference();
    return p === 'system' ? (this.systemDark() ? 'dark' : 'light') : p;
  });

  /** Seed colour, style and contrast picked on this device. */
  readonly appearance = signal<Appearance>(this.readAppearance());
  /** Contrast level rendered now (`system` resolves to high while the device asks for more contrast). */
  readonly contrastLevel = computed<ContrastLevel>(() => {
    const c = this.appearance().contrast;
    return c === 'system' ? (this.systemMoreContrast() ? 'high' : 'standard') : c;
  });
  readonly isDefault = computed(() => isDefaultAppearance(this.appearance()));

  private generator: Promise<Generator> | null = null;
  /** Surface colours for the `theme-color` metas: cached ones until the scheme is generated. */
  private readonly meta = signal<{ light: string; dark: string }>(this.readCachedMeta());

  constructor() {
    this.darkMedia?.addEventListener('change', (e) => this.systemDark.set(e.matches));
    this.contrastMedia?.addEventListener('change', (e) => this.systemMoreContrast.set(e.matches));
    effect(() => this.applyScheme());
    effect(() => {
      const a = this.appearance();
      untracked(() => void this.applyColors(a));
    });
  }

  /** Light / dark / system. */
  set(preference: ThemePreference): void {
    this.preference.set(preference);
    this.write(THEME_STORAGE_KEY, preference === 'system' ? null : preference);
  }

  setColor(color: ThemeColor): void {
    this.update({ color });
  }

  setVariant(variant: ThemeVariant): void {
    this.update({ variant });
  }

  setContrast(contrast: ThemeContrast): void {
    this.update({ contrast });
  }

  /** Remembers the colours extracted from a photo, so they stay on offer. */
  setImageColors(imageColors: string[]): void {
    this.update({ imageColors });
  }

  /** Back to "Predefinito", Tonal spot and system contrast (photo colours stay on offer). */
  resetAppearance(): void {
    this.update({ ...DEFAULT_APPEARANCE, imageColors: this.appearance().imageColors });
  }

  /** The colour generator, loaded on first use (also by the Aspetto screen for previews). */
  loadGenerator(): Promise<Generator> {
    return (this.generator ??= import('./dynamic-theme'));
  }

  private update(patch: Partial<Appearance>): void {
    const next = { ...this.appearance(), ...patch };
    this.appearance.set(next);
    this.write(APPEARANCE_STORAGE_KEY, isDefaultAppearance(next) && !next.imageColors.length ? null : JSON.stringify(next));
  }

  private async applyColors(a: Appearance): Promise<void> {
    let gen: Generator;
    try {
      gen = await this.loadGenerator();
    } catch {
      return; // Offline before the chunk was cached: the static (or cached) tokens stay.
    }
    if (a !== this.appearance()) return; // A newer choice is on its way.
    const { css, meta } = gen.generateTheme({ seed: a.color.seed, variant: a.variant, contrast: a.contrast });
    let style = this.document.getElementById(THEME_STYLE_ID);
    if (!style) {
      style = this.document.createElement('style');
      style.id = THEME_STYLE_ID;
      this.document.head.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
    this.meta.set(meta);
    this.write(THEME_CSS_STORAGE_KEY, JSON.stringify({ v: THEME_CSS_VERSION, css, ...meta }));
  }

  /** `data-theme` on `<html>` and the `theme-color` metas (browser / PWA chrome = the generated surface). */
  private applyScheme(): void {
    const root = this.document.documentElement;
    const p = this.preference();
    if (p === 'system') delete root.dataset['theme'];
    else root.dataset['theme'] = p;
    const meta = this.meta();
    // index.html has one theme-color meta per scheme (media queries); a forced theme overrides both.
    for (const el of Array.from(this.document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))) {
      const own = el.media.includes('dark') ? 'dark' : 'light';
      el.content = meta[p === 'system' ? own : p];
    }
  }

  private readPreference(): ThemePreference {
    const v = this.read(THEME_STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  }

  private readAppearance(): Appearance {
    return parseAppearance(this.read(APPEARANCE_STORAGE_KEY));
  }

  private readCachedMeta(): { light: string; dark: string } {
    try {
      const c = JSON.parse(this.read(THEME_CSS_STORAGE_KEY) ?? 'null') as { v?: number; light?: string; dark?: string } | null;
      if (c?.v === THEME_CSS_VERSION && c.light && c.dark) return { light: c.light, dark: c.dark };
    } catch {
      // Corrupt cache: fall back to the default surfaces.
    }
    return DEFAULT_THEME_COLOR;
  }

  private read(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  private write(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // Private mode or blocked storage: the choice still applies until the app is closed.
    }
  }
}
