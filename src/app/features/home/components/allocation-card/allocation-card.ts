import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AssetCategory } from '../../../../core/models/finance';
import { ChartSegment, DonutChart, Legend, LegendItem } from '../../../../shared/charts';
import { formatNumber, formatPercent } from '../../../../shared/format';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';

interface DriftRow {
  id: string;
  headline: string;
  supporting: string;
  delta: string;
  over: boolean;
}

/**
 * 2.1 "Allocation Card": donut + legend of the account's categories, rows for the categories out of
 * target, the agent's suggestion (dismissed by "Ignora" / "Applica pausa") and a link to manage the categories.
 */
@Component({
  selector: 'mu-allocation-card',
  imports: [Button, Callout, Card, DonutChart, Legend, List, ListIcon, ListItem, RouterLink],
  template: `
    <mu-card [gap]="16">
      <div class="top">
        <mu-donut-chart [size]="124" [thickness]="18.6" [gap]="3" [segments]="segments()">
          <span class="mu-headline-s">{{ count() }}</span>
          <span class="mu-body-s mu-text-variant">categorie</span>
        </mu-donut-chart>
        <mu-legend class="legend" [items]="legend()" />
      </div>

      @if (drift().length) {
        <mu-list surface="lowest">
          @for (row of drift(); track row.id) {
            <a mu-list-item [routerLink]="['/home/allocation', row.id]" [headline]="row.headline"
               [supporting]="row.supporting" [value]="row.delta" valueSub="punti"
               [valueTone]="row.over ? 'error' : 'warning'">
              <mu-list-icon leading [icon]="row.over ? 'trending_up' : 'trending_down'"
                            [tone]="row.over ? 'error' : 'warning'" />
            </a>
          }
        </mu-list>
      }

      @if (suggestion()) {
        <mu-callout icon="stars">
          {{ suggestion() }}
          <ng-container actions>
            <button mu-button="text" type="button" [disabled]="busy()" (click)="dismiss.emit('ignore')">Ignora</button>
            @if (canApply()) {
              <button mu-button type="button" [disabled]="busy()" (click)="dismiss.emit('apply')">{{ applyLabel() }}</button>
            }
          </ng-container>
        </mu-callout>
      }
      @if (error()) {
        <p class="mu-body-s error" role="alert">{{ error() }}</p>
      }
      @if (empty()) {
        <p class="mu-body-s mu-text-variant hint">
          Nessuna posizione ancora: quando ne aggiungi una, qui vedi come si divide il patrimonio tra le categorie.
        </p>
      }
    </mu-card>
  `,
  styles: `
    :host {
      display: block;
    }
    .top {
      display: flex;
      align-items: center;
      gap: 16px;
    }
    .legend {
      flex: 1 1 0;
      min-width: 0;
      /* mockup rows are 14px text with normal line height + 8px gap */
      line-height: normal;
    }
    .error {
      margin: 0;
      color: var(--mu-error);
    }
    .hint {
      margin: 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AllocationCard {
  readonly categories = input.required<AssetCategory[]>();
  /** Categories whose drift exceeds the tolerance. */
  readonly outOfTarget = input.required<AssetCategory[]>();
  /** Agent suggestion text; empty hides the banner. */
  readonly suggestion = input('');
  /** Label of the suggestion's primary button ("Applica pausa", "Aggiungi al piano"…). */
  readonly applyLabel = input('Applica pausa');
  /** Hide "Applica" when the person may not approve agent proposals. */
  readonly canApply = input(true);
  /** Disables the suggestion buttons while a request runs. */
  readonly busy = input(false);
  /** Error from the last suggestion action. */
  readonly error = input('');
  readonly dismiss = output<'ignore' | 'apply'>();

  /** Nothing to split yet: every category is at 0%. */
  protected readonly empty = computed(
    () => this.categories().length > 0 && this.categories().every((c) => !(c.actualPct > 0)),
  );

  /** Empty categories without a target say nothing ("Obbligazioni 0,0%"): left out of the donut and the legend. */
  private readonly shown = computed(() => this.categories().filter((c) => c.actualPct > 0 || c.hasTarget !== false));

  protected readonly count = computed(() => this.shown().length);

  protected readonly segments = computed<ChartSegment[]>(() =>
    this.shown().map((c) => ({ value: c.actualPct, color: c.color, label: c.label })),
  );

  protected readonly legend = computed<LegendItem[]>(() => {
    const off = new Set(this.outOfTarget().map((c) => c.id));
    return this.shown().map((c) => ({
      color: c.color,
      label: c.label,
      value: formatPercent(c.actualPct),
      tone: off.has(c.id) ? 'error' : 'default',
    }));
  });

  protected readonly drift = computed<DriftRow[]>(() =>
    this.outOfTarget().map((c) => {
      // the server's drift, so Home, Rischio and the agent say the same number
      const d = c.deviationPts ?? Math.round((c.actualPct - c.targetPct) * 10) / 10;
      return {
        id: c.id,
        headline: `${c.label} ${d > 0 ? 'sopra' : 'sotto'} il target`,
        supporting: `attuale ${formatPercent(c.actualPct)} · target ${formatPercent(c.targetPct)}`,
        delta: formatNumber(d, { decimals: 1, signed: true }),
        over: d > 0,
      };
    }),
  );
}
