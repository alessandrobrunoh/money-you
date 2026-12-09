import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { CATEGORY_ROLES } from '../../../../core/data/category-roles';
import { formatEuro, formatNumber } from '../../../../shared/format';
import { ActionHint } from '../../../../shared/ui/action-hint/action-hint';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Slider } from '../../../../shared/ui/slider/slider';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { RiskApi, RiskRuleTarget, limitPct, months } from '../../data/risk-api';
import { RiskRulesDto } from '../../data/risk.dto';

/** Italian number input ("12,5", "6") → number; `null` when empty or not a number. */
function parse(text: string): number | null {
  const cleaned = text.replace(/[^\d,.-]/g, '').replace(',', '.');
  if (!cleaned) return null;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function fieldText(v: number): string {
  return formatNumber(v, { decimals: Number.isInteger(v) ? 0 : 1 });
}

const ROLE_HELP: Record<string, string> = {
  cash: 'Quota massima in conti, depositi e liquidità.',
  equity: 'Quota massima in ETF globali, indici e singole azioni.',
  bond: 'Quota massima in obbligazioni e ETF obbligazionari.',
  thematic: 'Quota massima in ETF settoriali e tematici: la parte satellite.',
  crypto: 'Quota massima in crypto: è la parte più volatile.',
  trading: 'Quota massima in posizioni a breve termine.',
  commodity: 'Quota massima in oro e materie prime.',
  real_estate: 'Quota massima in immobili e fondi immobiliari.',
  other: 'Quota massima in tutto il resto.',
};

/**
 * Edit one risk rule (2.4): a slider plus a field for the exact value, the recommended value one tap away, and
 * "Nessun limite" for percentage rules. Saves the whole rule set with `PUT …/risk/rules`.
 *
 * @example <mu-risk-rule-sheet [(open)]="open" [target]="target()" [rules]="rules()" />
 */
@Component({
  selector: 'mu-risk-rule-sheet',
  imports: [ActionHint, BottomSheet, Button, Callout, Slider, Switch, TextField],
  template: `
    <mu-bottom-sheet [(open)]="open" [title]="title()">
      <p class="mu-body-m mu-text-variant text">{{ help() }}</p>

      @if (isProfile()) {
        <div class="row">
          <span class="mu-title-s" id="profile-min-label">Da</span>
          <span class="value">{{ fieldText(profileMin()) }}</span>
        </div>
        <mu-slider labelledby="profile-min-label" [min]="0" [max]="10" [step]="0.5" [format]="score"
                   [labels]="['0', '5', '10']" [value]="profileMin()" (valueChange)="setProfile('min', $event)" />
        <div class="row">
          <span class="mu-title-s" id="profile-max-label">A</span>
          <span class="value">{{ fieldText(profileMax()) }}</span>
        </div>
        <mu-slider labelledby="profile-max-label" [min]="0" [max]="10" [step]="0.5" [format]="score"
                   [labels]="['0', '5', '10']" [value]="profileMax()" (valueChange)="setProfile('max', $event)" />
      } @else {
        @if (!isMonths()) {
          <div class="row">
            <span class="mu-title-s" id="limit-switch-label">Limite attivo</span>
            <mu-switch labelledby="limit-switch-label" [(checked)]="enabled" />
          </div>
        }
        @if (enabled()) {
          <mu-slider
            [label]="isMonths() ? 'Mesi di spese' : 'Limite in percentuale'"
            [min]="0"
            [max]="sliderMax()"
            [step]="isMonths() ? 0.5 : 1"
            [format]="isMonths() ? monthsText : pctText"
            [labels]="isMonths() ? ['0', '6', '12'] : ['0%', '50%', '100%']"
            [value]="sliderValue()"
            (valueChange)="setValue($event)"
          />
          <mu-text-field
            [label]="isMonths() ? 'Mesi di spese' : 'Limite'"
            inputmode="decimal"
            [suffix]="isMonths() ? 'mesi' : '%'"
            [error]="fieldError()"
            [value]="text()"
            (valueChange)="text.set($event)"
          />
        }
      }

      @if (consequence(); as c) {
        <p class="mu-body-s mu-text-variant text">{{ c }}</p>
      }
      @if (recommendedText(); as rec) {
        <div class="row">
          <span class="mu-body-s mu-text-variant">{{ rec }}</span>
          @if (!isRecommended()) {
            <button mu-button="text" type="button" (click)="useRecommended()">Usa consigliato</button>
          }
        </div>
      }
      @if (error(); as err) {
        <mu-callout tone="error" variant="plain" icon="error">{{ err }}</mu-callout>
      }
      <mu-action-hint #hint [text]="reason()" />

      <ng-container actions>
        <button mu-button="outlined" size="m" type="button" (click)="open.set(false)">Annulla</button>
        <button mu-button size="m" type="button" [reason]="reason()" [disabled]="busy()"
                [attr.aria-describedby]="hint.id" (blocked)="hint.flash()" (click)="save()">Salva</button>
      </ng-container>
    </mu-bottom-sheet>
  `,
  styles: `
    .text {
      margin: 0;
    }
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 48px;
    }
    .value {
      font-weight: 600;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RiskRuleSheet {
  private readonly api = inject(RiskApi);

  readonly open = model(false);
  readonly target = input<RiskRuleTarget | null>(null);
  readonly rules = input<RiskRulesDto | null>(null);
  /** Turn a limit on when the sheet opens ("Aggiungi regola"). */
  readonly startEnabled = input(false);

  protected readonly enabled = signal(true);
  protected readonly text = signal('');
  protected readonly profileMin = signal(4);
  protected readonly profileMax = signal(6);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly fieldText = fieldText;
  protected readonly score = (v: number) => fieldText(v);
  protected readonly monthsText = (v: number) => months(v);
  protected readonly pctText = (v: number) => limitPct(v);

  protected readonly isMonths = computed(() => this.target()?.kind === 'emergency');
  protected readonly isProfile = computed(() => this.target()?.kind === 'profile');

  /** Saved value of the rule (`null` = no limit). */
  private readonly saved = computed<number | null>(() => {
    const t = this.target();
    const r = this.rules();
    if (!t || !r) return null;
    switch (t.kind) {
      case 'emergency':
        return r.emergencyFundMonths;
      case 'single':
        return r.maxSingleHoldingPct;
      case 'role':
        return r.roleLimits.find((l) => l.role === t.role)?.maxPct ?? null;
      case 'profile':
        return null;
    }
  });

  private readonly recommended = computed<number | null>(() => {
    const t = this.target();
    const r = this.rules();
    if (!t || !r) return null;
    switch (t.kind) {
      case 'emergency':
        return r.defaults.emergencyFundMonths;
      case 'single':
        return r.defaults.maxSingleHoldingPct;
      case 'role':
        return r.roleLimits.find((l) => l.role === t.role)?.defaultMaxPct ?? null;
      case 'profile':
        return null;
    }
  });

  protected readonly title = computed(() => {
    const t = this.target();
    if (!t) return '';
    switch (t.kind) {
      case 'emergency':
        return 'Fondo emergenza';
      case 'single':
        return 'Singola posizione';
      case 'profile':
        return 'Profilo di rischio';
      case 'role':
        return CATEGORY_ROLES.find((r) => r.value === t.role)?.label ?? t.role;
    }
  });

  protected readonly help = computed(() => {
    const t = this.target();
    if (!t) return '';
    switch (t.kind) {
      case 'emergency':
        return 'Quanti mesi di spese (costi fissi medi più budget variabile) vuoi tenere da parte. È anche il traguardo del tuo obiettivo «Fondo emergenza».';
      case 'single':
        return 'Quota massima del patrimonio in una sola posizione.';
      case 'profile':
        return 'Il punteggio di rischio (0–10) che ti va bene: Rischio ti dice se sei sopra o sotto.';
      case 'role':
        return ROLE_HELP[t.role] ?? '';
    }
  });

  protected readonly value = computed(() => parse(this.text()));
  protected readonly sliderMax = computed(() => (this.isMonths() ? Math.max(12, Math.ceil(this.value() ?? 0)) : 100));
  protected readonly sliderValue = computed(() => Math.min(this.sliderMax(), Math.max(0, this.value() ?? 0)));

  protected readonly fieldError = computed(() => {
    if (!this.enabled() || this.isProfile()) return null;
    const v = this.value();
    if (v === null) return 'Inserisci un numero';
    if (this.isMonths()) return v < 0 || v > 36 ? 'Da 0 a 36 mesi' : null;
    return v < 0 || v > 100 ? 'Da 0% a 100%' : null;
  });

  protected readonly reason = computed(() => {
    if (this.isProfile()) return this.profileMin() > this.profileMax() ? 'Il minimo non può superare il massimo' : '';
    return this.fieldError() ? 'Correggi il valore' : '';
  });

  protected readonly recommendedText = computed(() => {
    if (this.isProfile()) {
      const d = this.rules()?.defaults;
      return d ? `Consigliato: ${fieldText(d.profileMin)}–${fieldText(d.profileMax)}` : '';
    }
    const rec = this.recommended();
    if (rec === null) return this.target() ? 'Nessun limite consigliato' : '';
    return `Consigliato: ${this.isMonths() ? months(rec) : limitPct(rec)}`;
  });

  protected readonly isRecommended = computed(() => {
    if (this.isProfile()) {
      const d = this.rules()?.defaults;
      return !!d && d.profileMin === this.profileMin() && d.profileMax === this.profileMax();
    }
    const rec = this.recommended();
    return rec === null ? !this.enabled() : this.enabled() && this.value() === rec;
  });

  /** "Obiettivo: € 9.027 (3 mesi × € 3.009)" for the emergency fund. */
  protected readonly consequence = computed(() => {
    if (!this.isMonths()) return '';
    const expenses = this.api.emergency()?.monthlyExpenses ?? null;
    const v = this.value();
    if (expenses === null) return 'Imposta il budget del mese per sapere quanto vale in euro.';
    if (v === null || v < 0) return '';
    return `Obiettivo: ${formatEuro(Math.round(v * expenses))} (${months(v)} × ${formatEuro(expenses)} di spese al mese)`;
  });

  constructor() {
    // Load the saved value every time the sheet opens.
    effect(() => {
      if (!this.open()) return;
      const t = this.target();
      untracked(() => {
        this.error.set(null);
        const r = this.rules();
        if (t?.kind === 'profile' && r) {
          this.profileMin.set(r.profileMin);
          this.profileMax.set(r.profileMax);
          return;
        }
        const saved = this.saved();
        const start = saved ?? this.recommended() ?? 10;
        this.enabled.set(saved !== null || this.startEnabled() || t?.kind === 'emergency');
        this.text.set(fieldText(start));
      });
    });
  }

  protected setValue(v: number): void {
    this.text.set(fieldText(v));
  }

  protected setProfile(which: 'min' | 'max', v: number): void {
    if (which === 'min') {
      this.profileMin.set(v);
      if (v > this.profileMax()) this.profileMax.set(v);
    } else {
      this.profileMax.set(v);
      if (v < this.profileMin()) this.profileMin.set(v);
    }
  }

  protected useRecommended(): void {
    if (this.isProfile()) {
      const d = this.rules()?.defaults;
      if (d) {
        this.profileMin.set(d.profileMin);
        this.profileMax.set(d.profileMax);
      }
      return;
    }
    const rec = this.recommended();
    if (rec === null) {
      this.enabled.set(false);
    } else {
      this.enabled.set(true);
      this.text.set(fieldText(rec));
    }
  }

  protected async save(): Promise<void> {
    const t = this.target();
    const r = this.rules();
    if (!t || !r || this.reason() || this.busy()) return;
    const body = this.api.body(r);
    const v = this.enabled() ? this.value() : null;
    switch (t.kind) {
      case 'emergency':
        body.emergencyFundMonths = v ?? 0;
        break;
      case 'single':
        body.maxSingleHoldingPct = v;
        break;
      case 'role':
        body.roleLimits = [...body.roleLimits.filter((l) => l.role !== t.role), ...(v === null ? [] : [{ role: t.role, maxPct: v }])];
        break;
      case 'profile':
        body.profileMin = this.profileMin();
        body.profileMax = this.profileMax();
        break;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.save(body);
      this.open.set(false);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
