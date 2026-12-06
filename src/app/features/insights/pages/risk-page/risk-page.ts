import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BarList, BarListItem, Gauge, ProgressBar } from '../../../../shared/charts';
import { formatEuro, formatNumber, MINUS, NBSP } from '../../../../shared/format';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import {
  RISK_EXPOSURE,
  RISK_GOALS_NOTE,
  RISK_INFO,
  RISK_RULES,
  RISK_SCORE,
  STRESS_SCENARIOS,
} from '../../data/risk-page.mock';

/** 2.4 Rischio — risk gauge, the user's rules, exposure and stress tests. */
@Component({
  selector: 'mu-risk-page',
  imports: [BarList, Callout, Card, Gauge, IconButton, List, ListIcon, ListItem, Page, ProgressBar, RouterLink, SectionHeader, TopAppBar],
  templateUrl: './risk-page.html',
  styleUrl: './risk-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RiskPage {
  protected readonly score = RISK_SCORE;
  protected readonly scoreText = formatNumber(RISK_SCORE.value, { decimals: 1 });
  protected readonly goalsNote = RISK_GOALS_NOTE;
  protected readonly info = RISK_INFO;
  protected readonly showInfo = signal(false);

  protected readonly rules = RISK_RULES.map((r) => {
    const ok = r.kind === 'min' ? r.current >= r.limit : r.current <= r.limit;
    return { ...r, ok, progress: Math.min(100, (r.current / r.limit) * 100) };
  });
  protected readonly rulesOk = computed(() => this.rules.filter((r) => r.ok).length);

  protected readonly exposure: BarListItem[] = RISK_EXPOSURE.map((e) => ({
    label: e.label,
    value: e.pct,
    valueLabel: `${formatNumber(e.pct, { decimals: e.pct % 1 === 0 ? 0 : 1 })}%`,
    color: e.color,
  }));

  private readonly worstLoss = Math.max(...STRESS_SCENARIOS.map((s) => s.loss ?? 0));
  protected readonly scenarios = STRESS_SCENARIOS.map((s) => ({
    ...s,
    bad: s.loss !== undefined,
    // mockup writes losses as "− € 1.508" (spaced minus)
    value: s.loss !== undefined ? `${MINUS}${NBSP}${formatEuro(s.loss)}` : (s.outcome ?? ''),
    progress: s.loss !== undefined ? (s.loss / this.worstLoss) * 100 : 0,
  }));
}
