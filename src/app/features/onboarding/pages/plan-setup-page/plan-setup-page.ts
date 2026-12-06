import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { ChartSegment, DonutChart } from '../../../../shared/charts';
import { formatEuro, formatPercent } from '../../../../shared/format';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { OnboardingApi } from '../../data/onboarding-api';
import {
  PLAN_CATEGORIES,
  PlanCategory,
  PlanGroup,
  PlanLine,
  SAMPLE_PLAN_TEXT,
  groupPlanLines,
  parsePlanLines,
  planShares,
} from '../../data/onboarding-plan';

interface PlanRow extends PlanGroup {
  readonly subtitle: string;
  readonly icon: string;
  readonly color: string;
  readonly display: string;
}

const pct = (v: number) => formatPercent(v, { decimals: Number.isInteger(v) ? 0 : 1 });

/**
 * 1.2 Il tuo piano — first step after registration. Paste a messy list, the "agent" groups it into categories
 * (donut + list); "Usa l'esempio" loads the mockup's list. "Continua" saves it on the active account
 * (`OnboardingApi.saveSetup`: this month's budget and a draft plan) and goes to `/onboarding/connect`; a list
 * without euro amounts cannot become a plan and is not saved. "Salta" goes straight to `/home`.
 */
@Component({
  selector: 'mu-plan-setup-page',
  imports: [
    BottomActions,
    Button,
    Callout,
    Card,
    DonutChart,
    Icon,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Page,
    RouterLink,
    TextField,
    TopAppBar,
  ],
  templateUrl: './plan-setup-page.html',
  styleUrl: './plan-setup-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanSetupPage {
  private readonly router = inject(Router);
  private readonly api = inject(OnboardingApi);
  private readonly field = viewChild(TextField);

  /** Text of the pasted list. */
  protected readonly draft = signal('');
  protected readonly pasting = signal(true);
  protected readonly editing = signal(false);
  protected readonly lines = signal<PlanLine[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly groups = computed(() => groupPlanLines(this.lines()));
  protected readonly hasAmounts = computed(() => this.lines().some((l) => (l.amount ?? 0) > 0));

  protected readonly rows = computed<PlanRow[]>(() =>
    this.groups().map((g) => {
      const meta = PLAN_CATEGORIES[g.category];
      return {
        ...g,
        subtitle: meta.label,
        icon: meta.icon,
        color: meta.color,
        display: g.percent !== null ? pct(g.percent) : formatEuro(g.amount ?? 0),
      };
    }),
  );

  protected readonly entries = computed(() => this.lines().length);

  protected readonly segments = computed<ChartSegment[]>(() => {
    const shares = planShares(this.groups());
    return this.rows().map((r, i) => ({ value: shares[i], color: r.color, label: r.title }));
  });

  protected readonly total = computed(() => {
    const sum = this.segments().reduce((a, s) => a + s.value, 0);
    return pct(Math.round(sum * 10) / 10);
  });

  constructor() {
    afterNextRender(() => this.field()?.focus());
  }

  protected async startPaste(): Promise<void> {
    this.editing.set(false);
    this.pasting.set(true);
    try {
      const text = await navigator.clipboard?.readText();
      if (text?.trim()) this.draft.set(text);
    } catch {
      // clipboard not allowed: keep the current list in the box
    }
    setTimeout(() => this.field()?.focus());
  }

  protected useSample(): void {
    this.draft.set(SAMPLE_PLAN_TEXT);
    this.recognise();
  }

  protected recognise(): void {
    this.lines.set(parsePlanLines(this.draft()));
    this.pasting.set(false);
    this.error.set(null);
  }

  protected remove(category: PlanCategory): void {
    this.lines.update((list) => list.filter((l) => l.category !== category));
  }

  protected async continue(): Promise<void> {
    if (!this.lines().length || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.saveSetup(this.lines());
      await this.router.navigateByUrl('/onboarding/connect');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
