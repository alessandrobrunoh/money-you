import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BarList, BarListItem, Gauge, ProgressBar } from '../../../../shared/charts';
import { formatEuro, formatNumber, formatPercent, MINUS, NBSP } from '../../../../shared/format';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { RiskApi } from '../../data/risk-api';

const RISK_INFO =
  'Il punteggio va da 0 (tutto in liquidità) a 10 (tutto in asset molto volatili). È la media, pesata sul valore, della volatilità tipica del tipo di categoria di ogni posizione: liquidità 0, obbligazioni 3, immobili 4, materie prime 5, azioni ed ETF 6, tematici 7, trading 8, crypto 10. Il tipo si sceglie in Categorie. Le regole sono quelle consigliate: non si possono ancora modificare.';

/** 2.4 Rischio — risk gauge, the user's rules, exposure and stress tests. */
@Component({
  selector: 'mu-risk-page',
  imports: [BarList, Callout, Card, Gauge, IconButton, List, ListIcon, ListItem, Page, ProgressBar, RouterLink, SectionHeader, TopAppBar],
  providers: [RiskApi],
  templateUrl: './risk-page.html',
  styleUrl: './risk-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RiskPage {
  private readonly risk = inject(RiskApi);

  protected readonly score = this.risk.score;
  protected readonly scoreText = computed(() => formatNumber(this.score().value, { decimals: 1 }));
  protected readonly goalsNote = this.risk.goalsNote;
  protected readonly info = RISK_INFO;
  protected readonly showInfo = signal(false);

  protected readonly rules = computed(() =>
    this.risk.rules().map((r) => {
      const ok = r.kind === 'min' ? r.current >= r.limit : r.current <= r.limit;
      return { ...r, ok, progress: Math.min(100, (r.current / r.limit) * 100) };
    }),
  );
  protected readonly rulesOk = computed(() => this.rules().filter((r) => r.ok).length);

  protected readonly exposure = computed<BarListItem[]>(() =>
    this.risk.exposure().map((e) => ({
      label: e.label,
      value: e.pct,
      valueLabel: formatPercent(e.pct),
      color: e.color,
    })),
  );

  protected readonly scenarios = computed(() => {
    const list = this.risk.scenarios();
    const worstLoss = Math.max(0, ...list.map((s) => s.loss ?? 0));
    return list.map((s) => ({
      ...s,
      // a loss is always bad; an outcome ("1,7 mesi") follows its rule, so the page never says both red and green
      bad: s.loss !== undefined || s.ok === false,
      isLoss: s.loss !== undefined,
      // mockup writes losses as "− € 1.508" (spaced minus)
      value: s.loss !== undefined ? `${MINUS}${NBSP}${formatEuro(s.loss)}` : (s.outcome ?? ''),
      progress: s.loss !== undefined && worstLoss > 0 ? (s.loss / worstLoss) * 100 : 0,
    }));
  });
}
