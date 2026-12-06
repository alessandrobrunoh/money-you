import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { api } from '../../api/api-client';
import { SessionService } from '../../auth/session';
import { HouseholdStore } from '../../data/household-store';
import { PortfolioStore } from '../../data/portfolio-store';
import { SCREENS, ScreenDef } from '../screens';
import { Icon } from '../../../shared/ui/icon/icon';

/** The fields of `GET /goals` and `GET /agent/runs` the index needs to build real links. */
interface GoalIds {
  accounts: { accountId: string; goals: { id: string }[] }[];
}
interface RunId {
  id: string;
}

const SECTIONS: Record<string, string> = {
  '1': 'Onboarding, accesso e sicurezza',
  '2': 'Home e analisi',
  '3': 'Collegamenti e posizioni',
  '4': 'Piani',
  '5': 'Budget, costi e tasse',
  '6': 'Obiettivi',
  '7': 'Agente',
  '8': 'Conti e famiglia',
};

/** Dev index of every mockup screen (route `/screens`). */
@Component({
  selector: 'mu-screen-index',
  imports: [RouterLink, Icon],
  template: `
    <header>
      <h1 class="mu-headline-m">Schermate</h1>
      <p class="mu-body-m mu-text-variant">{{ total }} schermate dai mockup Material You</p>
    </header>
    @for (section of sections; track section.id) {
      <section>
        <h2 class="mu-title-m">{{ section.id }} · {{ section.title }}</h2>
        <ul>
          @for (s of section.screens; track s.code) {
            @let href = link(s);
            <li>
              <a [routerLink]="'/' + href">
                <span class="code mu-label-m">{{ s.code }}</span>
                <span class="mu-body-l">{{ s.title }}</span>
                <span class="path mu-body-s mu-text-variant">/{{ href }}</span>
                <mu-icon name="chevron_right" [size]="20" />
              </a>
            </li>
          }
        </ul>
      </section>
    }
  `,
  styles: `
    :host { display: block; padding: 24px 16px 48px; }
    header { margin-bottom: 24px; display: grid; gap: 4px; }
    section { margin-bottom: 24px; }
    h2 { margin: 0 4px 8px; }
    ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
    li a {
      display: grid;
      grid-template-columns: 40px 1fr auto;
      grid-template-rows: auto auto;
      align-items: center;
      column-gap: 12px;
      padding: 12px 16px;
      background: var(--mu-surface-container-low);
      border-radius: var(--mu-radius-group-inner);
    }
    li:first-child a { border-top-left-radius: 20px; border-top-right-radius: 20px; }
    li:last-child a { border-bottom-left-radius: 20px; border-bottom-right-radius: 20px; }
    li a:hover { background: var(--mu-surface-container-high); }
    .code {
      grid-row: span 2;
      display: inline-grid;
      place-items: center;
      height: 32px;
      border-radius: 16px;
      background: var(--mu-secondary-container);
      color: var(--mu-on-secondary-container);
    }
    .path { grid-column: 2; }
    mu-icon { grid-column: 3; grid-row: 1 / span 2; color: var(--mu-on-surface-variant); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScreenIndex {
  private readonly session = inject(SessionService);
  private readonly household = inject(HouseholdStore);
  private readonly portfolio = inject(PortfolioStore);

  private readonly goalsRes = httpResource<GoalIds>(() => (this.session.me() ? api('/goals') : undefined));
  private readonly runsRes = httpResource<RunId[]>(() => (this.session.me() ? api('/agent/runs?limit=1') : undefined));

  /**
   * Links with real API ids for the screens whose `example` is a mockup slug (`goals/giappone-2027`), taken from the
   * signed-in user's data. A screen without a match (signed out, no goal yet…) keeps its static example.
   */
  private readonly liveExamples = computed<Record<string, string | undefined>>(() => {
    const active = this.session.activeAccountId();
    const accounts = this.household.accountRows();
    const shared = accounts.find((a) => a.kind === 'joint') ?? accounts.find((a) => a.id === active);
    const child = accounts.find((a) => a.kind === 'child');
    const holdings = this.portfolio.holdings();
    const holding = holdings.find((h) => h.kind === 'security') ?? holdings[0];
    const goalGroups = this.goalsRes.hasValue() ? this.goalsRes.value().accounts : [];
    const goal = goalGroups.find((g) => g.accountId === active)?.goals[0] ?? goalGroups.flatMap((g) => g.goals)[0];
    const run = this.runsRes.hasValue() ? this.runsRes.value()[0] : undefined;
    return {
      '3.4': holding && `positions/${holding.id}`,
      '6.3': goal && `goals/${goal.id}`,
      '7.4': run && `agent/runs/${run.id}`,
      '8.4': shared && `accounts/${shared.id}/members`,
      '8.5': shared && `accounts/${shared.id}/invite`,
      '8.6': child && `accounts/child/${child.id}`,
    };
  });

  protected link(s: ScreenDef): string {
    return this.liveExamples()[s.code] ?? s.example ?? s.path;
  }

  protected readonly total = SCREENS.length;
  protected readonly sections = Object.entries(SECTIONS).map(([id, title]) => ({
    id,
    title,
    screens: SCREENS.filter((s) => s.code.split('.')[0] === id).sort(
      (a, b) => Number(a.code.split('.')[1]) - Number(b.code.split('.')[1]),
    ),
  }));
}
