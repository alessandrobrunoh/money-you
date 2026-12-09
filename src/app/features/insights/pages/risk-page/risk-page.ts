import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { CATEGORY_ROLES, CategoryRole } from '../../../../core/data/category-roles';
import { BarList, BarListItem, Gauge, ProgressBar } from '../../../../shared/charts';
import { formatDay, formatEuro, formatNumber, formatPercent, MINUS, NBSP } from '../../../../shared/format';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { RiskApi, RiskRuleTarget, limitPct, months } from '../../data/risk-api';
import { RiskRuleSheet } from './risk-rule-sheet';

const RISK_INFO =
  'Il punteggio va da 0 (tutto in liquidità) a 10 (tutto in asset molto volatili). È la media, pesata sul valore, della volatilità tipica del tipo di categoria di ogni posizione: liquidità 0, obbligazioni 3, immobili 4, materie prime 5, azioni ed ETF 6, tematici 7, trading 8, crypto 10. Il tipo si sceglie in Categorie. Le regole valgono per questo conto: toccane una per cambiarla. Il fondo emergenza si misura in mesi di spese (costi fissi medi più budget variabile) ed è lo stesso traguardo dell’obiettivo «Fondo emergenza».';

/** 2.4 Rischio — risk gauge, the account's editable rules, exposure and stress tests. */
@Component({
  selector: 'mu-risk-page',
  imports: [
    BarList,
    BottomSheet,
    Button,
    Callout,
    Card,
    ErrorState,
    Gauge,
    IconButton,
    List,
    ListIcon,
    ListItem,
    Page,
    ProgressBar,
    RiskRuleSheet,
    RouterLink,
    SectionHeader,
    TopAppBar,
  ],
  providers: [RiskApi],
  templateUrl: './risk-page.html',
  styleUrl: './risk-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RiskPage {
  protected readonly risk = inject(RiskApi);

  protected readonly score = this.risk.score;
  protected readonly scoreText = computed(() => formatNumber(this.score()?.value ?? 0, { decimals: 1 }));
  protected readonly goalsNote = this.risk.goalsNote;
  protected readonly info = RISK_INFO;
  protected readonly showInfo = signal(false);

  protected readonly rulesDto = this.risk.rulesDto;
  protected readonly canEdit = computed(() => this.rulesDto()?.canEdit ?? false);
  protected readonly rules = this.risk.rules;
  protected readonly measured = computed(() => this.rules().filter((r) => r.ok !== null));
  protected readonly rulesOk = computed(() => this.measured().filter((r) => r.ok).length);
  protected readonly rulesTitle = computed(() => (this.rulesDto()?.isDefault ? 'Regole consigliate' : 'Le tue regole'));
  protected readonly rulesNote = computed(() => {
    const r = this.rulesDto();
    if (!r) return '';
    if (r.isDefault) return 'Sono i limiti consigliati: toccane uno per adattarlo a te.';
    const who = r.updatedBy ? ` da ${r.updatedBy.displayName}` : '';
    return r.updatedAt ? `Modificate${who} il ${formatDay(r.updatedAt)}.` : '';
  });

  protected readonly profileText = computed(() => {
    const r = this.rulesDto();
    if (!r) return '';
    const n = (v: number) => formatNumber(v, { decimals: Number.isInteger(v) ? 0 : 1 });
    return `${n(r.profileMin)}–${n(r.profileMax)}`;
  });

  /** "Fondo emergenza di 6 mesi di spese, nessuna posizione oltre il 50%, Tematici fino al 15%…". */
  protected readonly defaultsText = computed(() => {
    const r = this.rulesDto();
    if (!r) return '';
    const d = r.defaults;
    const parts = [`fondo emergenza di ${months(d.emergencyFundMonths)} di spese`];
    if (d.maxSingleHoldingPct !== null) parts.push(`nessuna posizione oltre il ${limitPct(d.maxSingleHoldingPct)}`);
    for (const l of r.roleLimits) {
      if (l.defaultMaxPct !== null) parts.push(`${l.label} fino al ${limitPct(l.defaultMaxPct)}`);
    }
    const n = (v: number) => formatNumber(v, { decimals: Number.isInteger(v) ? 0 : 1 });
    parts.push(`profilo ${n(d.profileMin)}–${n(d.profileMax)}`);
    const text = `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}.`;
    return text.charAt(0).toUpperCase() + text.slice(1);
  });

  /** Roles without a limit, for "Aggiungi regola". */
  protected readonly unlimitedRoles = computed(() => {
    const r = this.rulesDto();
    if (!r) return [];
    const free = new Set(r.roleLimits.filter((l) => l.maxPct === null).map((l) => l.role));
    return CATEGORY_ROLES.filter((o) => free.has(o.value));
  });
  protected readonly singleOff = computed(() => this.rulesDto()?.maxSingleHoldingPct === null);

  protected readonly exposure = computed<BarListItem[]>(() =>
    this.risk.exposure().map((e) => ({
      label: e.label,
      value: e.pct,
      // One decimal everywhere (H16), and the limit next to the limited roles.
      valueLabel: formatPercent(e.pct, { decimals: 1 }),
      hint: e.maxPct !== null ? `max ${limitPct(e.maxPct)}` : undefined,
      color: e.color,
      muted: e.pct === 0,
    })),
  );

  protected readonly scenarios = computed(() => {
    const list = this.risk.scenarios();
    const worstLoss = Math.max(0, ...list.map((s) => s.loss ?? 0));
    return list.map((s) => ({
      ...s,
      // A loss is always bad; an outcome ("1,7 mesi") follows the emergency-fund rule, as the rule above does.
      bad: s.loss !== undefined || s.ok === false,
      isLoss: s.loss !== undefined,
      value: s.loss !== undefined ? `${MINUS}${NBSP}${formatEuro(s.loss)}` : (s.outcome ?? ''),
      progress: s.loss !== undefined && worstLoss > 0 ? (s.loss / worstLoss) * 100 : 0,
    }));
  });

  // ---------- editing ----------

  protected readonly sheetOpen = signal(false);
  protected readonly sheetTarget = signal<RiskRuleTarget | null>(null);
  protected readonly sheetStartEnabled = signal(false);
  protected readonly addOpen = signal(false);
  protected readonly resetOpen = signal(false);
  protected readonly resetBusy = signal(false);
  protected readonly resetError = signal<string | null>(null);

  protected edit(target: RiskRuleTarget, startEnabled = false): void {
    this.sheetTarget.set(target);
    this.sheetStartEnabled.set(startEnabled);
    this.sheetOpen.set(true);
  }

  protected add(target: RiskRuleTarget): void {
    this.addOpen.set(false);
    // Let the picker close (and its history entry settle) before the editor opens.
    setTimeout(() => this.edit(target, true));
  }

  protected async reset(): Promise<void> {
    if (this.resetBusy()) return;
    this.resetBusy.set(true);
    this.resetError.set(null);
    try {
      await this.risk.reset();
      this.resetOpen.set(false);
    } catch (err) {
      this.resetError.set(errorMessage(err));
    } finally {
      this.resetBusy.set(false);
    }
  }

  protected roleTarget(role: CategoryRole): RiskRuleTarget {
    return { kind: 'role', role };
  }
}
