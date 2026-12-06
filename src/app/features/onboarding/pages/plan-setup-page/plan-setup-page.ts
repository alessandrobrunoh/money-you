import { ChangeDetectionStrategy, Component, computed, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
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
import {
  PLAN_CATEGORIES,
  PlanGroup,
  SAMPLE_PLAN_TEXT,
  parsePlanText,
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
 * 1.2 Il tuo piano — paste a messy list, the "agent" groups it into categories (donut + list).
 * "Incolla" opens a text box (pre-filled from the clipboard when allowed), "Riconosci" parses it,
 * "Modifica" lets you drop rows, "Continua" → `/onboarding/connect`.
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
  private readonly field = viewChild(TextField);

  /** Text of the pasted list (the mockup example by default). */
  protected readonly draft = signal(SAMPLE_PLAN_TEXT);
  protected readonly pasting = signal(false);
  protected readonly editing = signal(false);
  protected readonly groups = signal<PlanGroup[]>(parsePlanText(SAMPLE_PLAN_TEXT));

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

  protected readonly entries = computed(() => this.groups().reduce((a, g) => a + g.count, 0));

  protected readonly segments = computed<ChartSegment[]>(() => {
    const shares = planShares(this.groups());
    return this.rows().map((r, i) => ({ value: shares[i], color: r.color, label: r.title }));
  });

  protected readonly total = computed(() => {
    const sum = this.segments().reduce((a, s) => a + s.value, 0);
    return pct(Math.round(sum * 10) / 10);
  });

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

  protected recognise(): void {
    this.groups.set(parsePlanText(this.draft()));
    this.pasting.set(false);
  }

  protected remove(id: string): void {
    this.groups.update((list) => list.filter((g) => g.id !== id));
  }
}
