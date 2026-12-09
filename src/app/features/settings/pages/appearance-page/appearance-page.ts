import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import type { SchemePreview } from '../../../../core/theme/dynamic-theme';
import {
  CONTRAST_OPTIONS,
  DEFAULT_SEED,
  PRESET_SEEDS,
  THEME_OPTIONS,
  ThemeColor,
  ThemeContrast,
  ThemePreference,
  ThemeService,
  ThemeVariant,
  VARIANT_OPTIONS,
  colorLabel,
  normalizeHex,
} from '../../../../core/theme/theme';
import { ProgressBar } from '../../../../shared/charts/progress-bar/progress-bar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';

type Generator = typeof import('../../../../core/theme/dynamic-theme');

interface ColorOption {
  id: string;
  label: string;
  color: ThemeColor;
  /** Android-style swatch: primary / secondary / tertiary at tone 80 (seed only until the generator has loaded). */
  swatch: [string, string, string];
  selected: boolean;
}

interface VariantTile {
  value: ThemeVariant;
  label: string;
  description: string;
  preview: SchemePreview | null;
}

/** Category tokens shown in the preview, so the person sees chart colours follow the seed too. */
const PREVIEW_CATEGORIES = ['etf', 'cash', 'thematic', 'crypto', 'trading'] as const;

/**
 * 1.11 Aspetto — Material You on this device: light / dark, seed colour ("Predefinito", curated seeds, a custom
 * colour, or colours extracted from a photo), scheme style and contrast. Every change applies live through
 * `ThemeService`; previews come from the same generator (`core/theme/dynamic-theme.ts`).
 */
@Component({
  selector: 'mu-appearance-page',
  imports: [TopAppBar, Page, SectionHeader, ButtonGroup, Button, Icon, Callout, Card, Badge, ProgressBar, BottomActions],
  templateUrl: './appearance-page.html',
  styleUrl: './appearance-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppearancePage {
  protected readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly themeOptions: ButtonGroupOption<ThemePreference>[] = [...THEME_OPTIONS];
  protected readonly contrastOptions: ButtonGroupOption<ThemeContrast>[] = [...CONTRAST_OPTIONS];
  protected readonly categories = PREVIEW_CATEGORIES;

  private readonly gen = signal<Generator | null>(null);
  protected readonly extracting = signal(false);
  protected readonly imageError = signal<string | null>(null);

  constructor() {
    this.theme.loadGenerator().then(
      (g) => this.gen.set(g),
      () => this.imageError.set('Non riesco a caricare i colori: controlla la connessione e riprova.'),
    );
  }

  private swatchOf(seed: string): [string, string, string] {
    const g = this.gen();
    return g ? g.seedSwatch(seed, this.theme.appearance().variant) : [seed, seed, seed];
  }

  private isSelected(color: ThemeColor): boolean {
    const current = this.theme.appearance().color;
    return current.source === color.source && current.seed === color.seed;
  }

  /** "Predefinito", the curated seeds and the custom colour. */
  protected readonly colorOptions = computed<ColorOption[]>(() => {
    const options: ColorOption[] = [
      { id: 'default', label: 'Predefinito, viola', color: { source: 'default', seed: DEFAULT_SEED }, swatch: this.swatchOf(DEFAULT_SEED), selected: false },
      ...PRESET_SEEDS.map((p) => ({
        id: p.seed,
        label: p.label,
        color: { source: 'preset' as const, seed: p.seed },
        swatch: this.swatchOf(p.seed),
        selected: false,
      })),
    ];
    for (const o of options) o.selected = this.isSelected(o.color);
    return options;
  });

  protected readonly customSeed = computed(() => {
    const c = this.theme.appearance().color;
    return c.source === 'custom' ? c.seed : null;
  });
  protected readonly customSwatch = computed(() => {
    const seed = this.customSeed();
    return seed ? this.swatchOf(seed) : null;
  });

  protected readonly imageOptions = computed<ColorOption[]>(() =>
    this.theme.appearance().imageColors.map((seed, i) => {
      const color: ThemeColor = { source: 'image', seed };
      return { id: seed, label: `Colore ${i + 1} della foto`, color, swatch: this.swatchOf(seed), selected: this.isSelected(color) };
    }),
  );

  protected readonly colorSummary = computed(() => colorLabel(this.theme.appearance().color));

  /** One live preview per style, for the current seed, scheme and contrast. */
  protected readonly variants = computed<VariantTile[]>(() => {
    const g = this.gen();
    const { color } = this.theme.appearance();
    const dark = this.theme.scheme() === 'dark';
    const contrast = this.theme.contrastLevel();
    return VARIANT_OPTIONS.map((v) => ({
      ...v,
      preview: g ? g.schemePreview(color.seed, v.value, dark, contrast) : null,
    }));
  });

  protected readonly contrastHint = computed(() =>
    this.theme.appearance().contrast === 'system'
      ? this.theme.contrastLevel() === 'high'
        ? 'Il dispositivo chiede più contrasto: ora è alto.'
        : 'Standard, oppure alto quando il dispositivo chiede più contrasto.'
      : 'Testi e bordi più marcati con Medio e Alto.',
  );

  protected pickColor(color: ThemeColor): void {
    this.theme.setColor(color);
  }

  /** Opens the system colour picker (`showPicker` where supported, a synthetic click on older Safari). */
  protected openPicker(input: HTMLInputElement): void {
    try {
      input.showPicker();
    } catch {
      input.click();
    }
  }

  protected onCustom(event: Event): void {
    const seed = normalizeHex((event.target as HTMLInputElement).value);
    if (seed) this.theme.setColor({ source: 'custom', seed });
  }

  protected async onImage(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // picking the same photo again must fire `change`
    if (!file) return;
    this.imageError.set(null);
    this.extracting.set(true);
    try {
      const { colorsFromImage } = await import('../../../../core/theme/image-colors');
      const colors = await colorsFromImage(file, 4);
      if (!colors.length) {
        this.imageError.set('In questa foto non ci sono colori abbastanza vivaci: provane un’altra.');
        return;
      }
      this.theme.setImageColors(colors);
      this.theme.setColor({ source: 'image', seed: colors[0] });
    } catch {
      this.imageError.set('Non riesco a leggere questa immagine. Prova con una foto JPEG o PNG.');
    } finally {
      this.extracting.set(false);
    }
  }

  /** Arrow keys / Home / End move between the options of a radio group (roving focus, as in the category sheet). */
  protected onGroupKeydown(event: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const group = (event.currentTarget as HTMLElement | null) ?? this.host;
    const opts = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
    const i = opts.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? opts.length - 1 : (i + step + opts.length) % opts.length;
    opts[next]?.focus();
  }
}
