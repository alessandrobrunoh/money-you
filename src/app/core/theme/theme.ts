import { DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';

/** Appearance chosen on this device: follow the system, or force light or dark. */
export type ThemePreference = 'system' | 'light' | 'dark';

/** `localStorage` key, also read by the inline script in `index.html` so the first paint has the right colours. */
export const THEME_STORAGE_KEY = 'mu-theme';

/** Browser chrome colour (status bar, task switcher) per scheme: the app surface. */
const THEME_COLOR = { light: '#fef7ff', dark: '#141218' } as const;

export const THEME_OPTIONS: readonly { value: ThemePreference; label: string; icon: string }[] = [
  { value: 'system', label: 'Sistema', icon: 'brightness_auto' },
  { value: 'light', label: 'Chiaro', icon: 'light_mode' },
  { value: 'dark', label: 'Scuro', icon: 'dark_mode' },
];

/**
 * Light / dark appearance, stored per device (not per account: two people sharing a phone see the same theme).
 *
 * `system` removes `data-theme` from `<html>`, so `styles.scss` follows `prefers-color-scheme`; `light` and `dark` set
 * it and win over the system. The `theme-color` metas follow, so the browser chrome matches the app.
 *
 * @example
 * protected readonly theme = inject(ThemeService);
 * <mu-button-group label="Tema" [options]="themeOptions" [value]="theme.preference()" (valueChange)="theme.set($event)" />
 * theme.scheme()   // 'light' | 'dark' actually shown now (for canvas or chart code that can't use CSS tokens)
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly media = this.document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.media?.matches ?? false);

  /** What the person picked on this device. */
  readonly preference = signal<ThemePreference>(this.read());
  /** The scheme on screen now. */
  readonly scheme = computed<'light' | 'dark'>(() => {
    const p = this.preference();
    return p === 'system' ? (this.systemDark() ? 'dark' : 'light') : p;
  });

  constructor() {
    this.media?.addEventListener('change', (e) => {
      this.systemDark.set(e.matches);
      this.apply();
    });
    this.apply();
  }

  set(preference: ThemePreference): void {
    this.preference.set(preference);
    try {
      if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Private mode or blocked storage: the choice still applies until the app is closed.
    }
    this.apply();
  }

  private read(): ThemePreference {
    try {
      const v = localStorage.getItem(THEME_STORAGE_KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch {
      return 'system';
    }
  }

  private apply(): void {
    const root = this.document.documentElement;
    const p = this.preference();
    if (p === 'system') delete root.dataset['theme'];
    else root.dataset['theme'] = p;
    // index.html has one theme-color meta per scheme (media queries); a forced theme overrides both.
    for (const meta of Array.from(this.document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))) {
      const own = meta.media.includes('dark') ? 'dark' : 'light';
      meta.content = THEME_COLOR[p === 'system' ? own : p];
    }
  }
}
