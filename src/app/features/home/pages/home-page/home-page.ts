import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, errorMessage } from '../../../../core/api/api-error';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { PortfolioStore } from '../../../../core/data/portfolio-store';
import { formatEuro } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { PendingApprovals } from '../../../accounts/data/pending-approvals';
import { Media } from '../../../../shared/ui/media/media';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { ProfileMenu } from '../../../settings/components/profile-menu/profile-menu';
import { AccountCards } from '../../components/account-cards/account-cards';
import { AllocationCard } from '../../components/allocation-card/allocation-card';
import { BudgetCard } from '../../components/budget-card/budget-card';
import { AddSheet } from '../../../positions/components/add-sheet/add-sheet';
import { maskAmount } from '../../components/mask';
import { PlanCard } from '../../components/plan-card/plan-card';
import { QuickLinks } from '../../components/quick-links/quick-links';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { WealthHero } from '../../components/wealth-hero/wealth-hero';
import { HomeApi } from '../../data/home-api';
import { ACCOUNT_CARD_SHAPE, HOME_QUICK_LINKS, HomeAccountCard, PLAN_ACTION_LINK, PlanAction } from '../../data/home.models';
import { SuggestionsApi, applyLabel } from '../../data/suggestions-api';

/** How many accounts fit in the "I tuoi conti" row. */
const ACCOUNT_CARDS = 3;

/** 2.1 Home — net worth, monthly plan, morning report, allocation, accounts and shortcuts. */
@Component({
  selector: 'mu-home-page',
  imports: [
    AccountCards,
    AddSheet,
    AllocationCard,
    Avatar,
    BudgetCard,
    Card,
    Fab,
    Icon,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Media,
    Page,
    PlanCard,
    ProfileMenu,
    QuickLinks,
    RouterLink,
    SectionHeader,
    StrongAuthSheet,
    TopAppBar,
    WealthHero,
  ],
  providers: [HomeApi, SuggestionsApi],
  templateUrl: './home-page.html',
  styleUrl: './home-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePage {
  protected readonly household = inject(HouseholdStore);
  protected readonly portfolio = inject(PortfolioStore);
  protected readonly session = inject(SessionService);
  protected readonly home = inject(HomeApi);
  private readonly suggestions = inject(SuggestionsApi);
  private readonly router = inject(Router);

  protected readonly quickLinks = HOME_QUICK_LINKS;
  /** "Cosa vuoi aggiungere?" behind the FAB. */
  protected readonly addOpen = signal(false);

  /** Plans and multi-signature requests waiting for me on any account: one tap opens each, on the right account. */
  protected readonly approvals = inject(PendingApprovals);
  protected readonly approvalsTitle = computed(() => {
    const n = this.approvals.count();
    return n === 1 ? '1 cosa da approvare' : `${n} cose da approvare`;
  });

  protected readonly hidden = this.household.hideAmounts;

  /** Accounts of the household in API order, at most three, always including the active one. */
  protected readonly accountCards = computed<HomeAccountCard[]>(() => {
    const householdId = this.session.me()?.household.id;
    const rows = this.household
      .accountRows()
      .filter((a) => a.householdId === householdId && !a.isSimulated && a.status !== 'closed');
    const activeId = this.household.activeAccountId();
    let shown = rows.slice(0, ACCOUNT_CARDS);
    const active = rows.find((a) => a.id === activeId);
    if (active && !shown.includes(active)) shown = [...shown.slice(0, ACCOUNT_CARDS - 1), active];
    return shown.map((a) => ({
      accountId: a.id,
      shape: ACCOUNT_CARD_SHAPE[a.kind] ?? 'circle',
      // a child account opens its page; the active one the switcher; any other switches on tap
      link: a.kind === 'child' ? `/accounts/child/${a.id}` : a.id === activeId ? '/accounts/switch' : '',
    }));
  });

  // ----- Agent suggestion under the out-of-target rows -----
  protected readonly suggestion = this.suggestions.allocation;
  protected readonly suggestionText = computed(() => this.suggestion()?.title ?? '');
  protected readonly suggestionApplyLabel = computed(() => applyLabel(this.suggestion()?.kind ?? ''));
  protected readonly canApplySuggestion = computed(() => {
    const s = this.suggestion();
    return s ? this.suggestions.canApply(s) : false;
  });
  protected readonly suggestionBusy = signal(false);
  protected readonly suggestionError = signal('');
  private readonly auth = viewChild.required(StrongAuthSheet);

  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    const word = h >= 5 && h < 13 ? 'Buongiorno' : h < 18 && h >= 13 ? 'Buon pomeriggio' : 'Buonasera';
    return `${word}, ${this.household.me().name}`;
  });

  protected readonly familyAction = computed(() =>
    maskAmount(`Tutta la famiglia ${formatEuro(this.household.familyTotal())}`, this.hidden()),
  );

  protected readonly bellLabel = computed(() => {
    const n = this.home.unread();
    return n === 0 ? 'Notifiche' : `Notifiche, ${n} ${n === 1 ? 'non letta' : 'non lette'}`;
  });

  protected onPlanAction(action: PlanAction): void {
    void this.router.navigateByUrl(PLAN_ACTION_LINK[action]);
  }

  protected async onSuggestion(action: 'ignore' | 'apply'): Promise<void> {
    const s = this.suggestion();
    if (!s || this.suggestionBusy()) return;
    this.suggestionError.set('');
    this.suggestionBusy.set(true);
    try {
      if (action === 'ignore') {
        await this.suggestions.ignore(s);
      } else {
        await this.applySuggestion();
      }
    } catch (err) {
      if (err instanceof ApiError && err.needsStrongAuth) void this.auth().ask().then((ok) => (ok ? this.retryApply() : undefined));
      else this.suggestionError.set(errorMessage(err));
    } finally {
      this.suggestionBusy.set(false);
    }
  }

  /** After the password sheet: retry "Applica" once. */
  protected async retryApply(): Promise<void> {
    this.suggestionBusy.set(true);
    try {
      await this.applySuggestion();
    } catch (err) {
      this.suggestionError.set(errorMessage(err));
    } finally {
      this.suggestionBusy.set(false);
    }
  }

  private async applySuggestion(): Promise<void> {
    const s = this.suggestion();
    if (!s) return;
    const res = await this.suggestions.apply(s);
    // Nothing is executed by the server: open the screen where the change is completed, unless it's already done.
    if (s.kind !== 'add_to_monthly_run') void this.router.navigateByUrl(res.nextStep.link);
  }
}
