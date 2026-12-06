import { ChangeDetectionStrategy, Component, ElementRef, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Icon } from '../../../../shared/ui/icon/icon';
import { OnboardingHero } from '../../components/onboarding-hero/onboarding-hero';
import { WELCOME_SLIDES } from '../../data/onboarding-welcome.mock';

/**
 * 1.1 Benvenuto — onboarding carousel (swipe or tap the dots). "Inizia" creates an account (`/register`, then the
 * setup 1.2–1.3); "Ho già un account" goes to `/login`. The mockup's "Ripristina da backup" is gone: there is no
 * device backup to restore, the data lives on the server.
 */
@Component({
  selector: 'mu-welcome-page',
  imports: [BottomActions, Button, Icon, OnboardingHero, RouterLink],
  templateUrl: './welcome-page.html',
  styleUrl: './welcome-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WelcomePage {
  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');

  protected readonly slides = WELCOME_SLIDES;
  protected readonly active = signal(0);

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
}
