import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { formatEuro } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Media } from '../../../../shared/ui/media/media';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AccountCards } from '../../components/account-cards/account-cards';
import { AllocationCard } from '../../components/allocation-card/allocation-card';
import { maskAmount } from '../../components/mask';
import { PlanCard } from '../../components/plan-card/plan-card';
import { QuickLinks } from '../../components/quick-links/quick-links';
import { WealthHero } from '../../components/wealth-hero/wealth-hero';
import {
  HOME_ACCOUNT_CARDS,
  HOME_AGENT_SUGGESTION,
  HOME_MORNING_REPORT,
  HOME_PLAN,
  HOME_QUICK_LINKS,
  PlanAction,
} from '../../data/home.mock';

/** 2.1 Home — net worth, monthly plan, morning report, allocation, accounts and shortcuts. */
@Component({
  selector: 'mu-home-page',
  imports: [
    AccountCards,
    AllocationCard,
    Avatar,
    Card,
    Fab,
    Icon,
    IconButton,
    ListIcon,
    Media,
    Page,
    PlanCard,
    QuickLinks,
    RouterLink,
    SectionHeader,
    TopAppBar,
    WealthHero,
  ],
  templateUrl: './home-page.html',
  styleUrl: './home-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePage {
  protected readonly household = inject(HouseholdStore);
  protected readonly portfolio = inject(PortfolioStore);
  private readonly router = inject(Router);

  protected readonly plan = HOME_PLAN;
  protected readonly report = HOME_MORNING_REPORT;
  protected readonly quickLinks = HOME_QUICK_LINKS;
  protected readonly accountCards = HOME_ACCOUNT_CARDS;

  protected readonly hidden = this.household.hideAmounts;
  protected readonly suggestionVisible = signal(true);
  protected readonly suggestion = computed(() => (this.suggestionVisible() ? HOME_AGENT_SUGGESTION : ''));

  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    const word = h >= 5 && h < 13 ? 'Buongiorno' : h < 18 && h >= 13 ? 'Buon pomeriggio' : 'Buonasera';
    return `${word}, ${this.household.me().name}`;
  });

  protected readonly familyAction = computed(() =>
    maskAmount(`Famiglia ${formatEuro(this.household.familyTotal())}`, this.hidden()),
  );

  protected onPlanAction(action: PlanAction): void {
    if (action === 'edit') {
      void this.router.navigateByUrl('/plans/targets');
    } else {
      void this.router.navigateByUrl('/plans/monthly');
    }
  }
}
