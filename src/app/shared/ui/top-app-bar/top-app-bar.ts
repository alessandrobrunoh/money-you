import { booleanAttribute, ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { Location } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { IconButton } from '../icon-button/icon-button';

export type TopAppBarLeading = 'back' | 'close' | 'none';

/**
 * Screen header. Two variants seen in the mockups:
 *
 * - `small` (default): 64px row with leading button and a 22px title inline
 *   (2.2 "Allocazione", 2.3 "Statistiche", 3.6 "Nuova posizione" with `leading="close"`).
 *   Sticky by default; it tints to surface-container once the page scrolls.
 * - `large`: icon row on top, then a 32px (`titleSize="l"`, default) or 28px (`"m"`) headline with
 *   optional `eyebrow` ("PASSO 1 DI 3", 12px primary/tertiary) and `subtitle` (14px variant)
 *   (3.1 "Collegamenti", 4.1 "I miei piani", 1.8 "Sicurezza e privacy").
 *
 * Leading: `back` (arrow) / `close` (×) / `none` (12px spacer, used by tab roots). The button
 * navigates to `backLink` when set, otherwise goes back in history (falling back to `/home` on a
 * fresh load). Set `[handleLeading]="false"` and listen to `(leadingClick)` to take over.
 *
 * Slots:
 * - default → trailing actions: `<button mu-icon-button icon="more_vert" label="Altro">`
 * - `[start]` → custom content after the leading area (2.1 account chip)
 * - `[below]` → content under the title, 16px side padding (wavy step progress, chips)
 *
 * @example
 * <mu-top-app-bar title="Allocazione">
 *   <button mu-icon-button icon="more_vert" label="Altre opzioni"></button>
 * </mu-top-app-bar>
 *
 * <mu-top-app-bar variant="large" title="Collegamenti" subtitle="3 piattaforme collegate" />
 *
 * <mu-top-app-bar variant="large" titleSize="m" eyebrow="PASSO 1 DI 3" title="Come dividi i soldi ogni mese?" />
 *
 * <mu-top-app-bar variant="large" leading="none" title="Posizioni" subtitle="Aggiornato 2 giorni fa">
 *   <button mu-icon-button icon="search" label="Cerca"></button>
 *   <button mu-icon-button icon="sync" label="Aggiorna"></button>
 * </mu-top-app-bar>
 *
 * <mu-top-app-bar title="Bozza v4" leading="close" backLink="/obiettivi/piani">
 *   <div below>…wavy step progress…</div>
 * </mu-top-app-bar>
 */
@Component({
  selector: 'mu-top-app-bar',
  imports: [IconButton, RouterLink],
  templateUrl: './top-app-bar.html',
  styleUrl: './top-app-bar.scss',
  host: {
    '[class]': '"variant-" + variant()',
    '[class.sticky]': 'sticky() && variant() === "small"',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopAppBar {
  private readonly location = inject(Location);
  private readonly router = inject(Router);

  /** Title text. */
  readonly title = input('');
  /** `small` (inline 22px title, default) or `large` (headline below the icon row). */
  readonly variant = input<'small' | 'large'>('small');
  /** Large headline size: `l` 32px (default) or `m` 28px. */
  readonly titleSize = input<'l' | 'm'>('l');
  /** Small line above the large title ("PASSO 1 DI 3"). */
  readonly eyebrow = input('');
  /** Eyebrow colour: `primary` (default) or `tertiary` (1.5 "NUOVO DISPOSITIVO RILEVATO"). */
  readonly eyebrowTone = input<'primary' | 'tertiary'>('primary');
  /** 14px line under the large title. */
  readonly subtitle = input('');
  /** Leading control. Default `back`. */
  readonly leading = input<TopAppBarLeading>('back');
  /** Route for the leading button (renders a link). Default: history back. */
  readonly backLink = input<string | undefined>(undefined);
  /** Accessible label of the leading button. Default "Indietro" / "Chiudi". */
  readonly leadingLabel = input<string | undefined>(undefined);
  /** Run the default back navigation on leading click. Default true. */
  readonly handleLeading = input(true, { transform: booleanAttribute });
  /** Stick to the top while scrolling (small variant only). Default true. */
  readonly sticky = input(true, { transform: booleanAttribute });

  /** Emitted on every leading button click. */
  readonly leadingClick = output<void>();

  protected readonly leadingIcon = computed(() => (this.leading() === 'close' ? 'close' : 'arrow_back'));
  protected readonly resolvedLeadingLabel = computed(
    () => this.leadingLabel() ?? (this.leading() === 'close' ? 'Chiudi' : 'Indietro'),
  );

  protected onLeading(): void {
    this.leadingClick.emit();
    if (!this.handleLeading() || this.backLink()) return;
    const state = this.location.getState() as { navigationId?: number } | null;
    if ((state?.navigationId ?? 1) > 1) {
      this.location.back();
    } else {
      void this.router.navigateByUrl('/home');
    }
  }
}
