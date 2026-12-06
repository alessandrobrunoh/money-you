import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Icon } from '../../../../shared/ui/icon/icon';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { OnboardingHero } from '../../components/onboarding-hero/onboarding-hero';
import { WELCOME_SLIDES } from '../../data/onboarding-welcome.mock';

/**
 * 1.1 Benvenuto — onboarding carousel (swipe or tap the dots), "Inizia" starts the setup
 * (`/onboarding/plan`), "Ripristina da backup" opens a small sheet.
 */
@Component({
  selector: 'mu-welcome-page',
  imports: [BottomActions, BottomSheet, Button, Icon, List, ListIcon, ListItem, OnboardingHero, RouterLink],
  templateUrl: './welcome-page.html',
  styleUrl: './welcome-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WelcomePage {
  private readonly router = inject(Router);
  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');

  protected readonly slides = WELCOME_SLIDES;
  protected readonly active = signal(0);
  protected readonly restoreOpen = signal(false);

  protected onScroll(): void {
    const el = this.track().nativeElement;
    const index = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
    this.active.set(Math.min(this.slides.length - 1, Math.max(0, index)));
  }

  protected goTo(index: number): void {
    const el = this.track().nativeElement;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: index * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
    this.active.set(index);
  }

  protected onKey(event: KeyboardEvent): void {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    this.goTo(Math.min(this.slides.length - 1, Math.max(0, this.active() + delta)));
  }

  protected restore(): void {
    this.restoreOpen.set(false);
    void this.router.navigateByUrl('/login');
  }
}
