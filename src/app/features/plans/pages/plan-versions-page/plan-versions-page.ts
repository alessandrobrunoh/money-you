import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatEuro } from '../../../../shared/format';
import { Callout } from '../../../../shared/ui/callout/callout';
import { ErrorState } from '../../../../shared/ui/error-state/error-state';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { STATUS_VIEW, shortDate, versionPeriod, versionTitle } from '../../data/plan-view';
import { plansResource } from '../../data/plans-api';
import { PlanListItemDto } from '../../data/plans.dto';

/** "Proposta da Papà il 3 mar 2026 · approvata il 4 mar 2026": who proposed the version and how it ended. */
export function versionStory(p: PlanListItemDto): string {
  const who = p.submitter ?? p.creator;
  const proposed = p.status === 'draft' ? 'Bozza' : 'Proposta';
  const when = p.submittedAt ?? p.createdAt;
  const parts = [`${proposed}${who ? ` da ${who.displayName}` : ''} il ${shortDate(when)}`];
  if (p.approvedAt) parts.push(`approvata il ${shortDate(p.approvedAt)}`);
  else if (p.rejectedAt) parts.push(`rifiutata il ${shortDate(p.rejectedAt)}`);
  else if (p.status === 'pending_approval') parts.push(`${p.approvals.approved.length} di ${p.approvals.total} firme`);
  return parts.join(' · ');
}

/** 4.7 Versioni del piano — every version of the account's plan, newest first. */
@Component({
  selector: 'mu-plan-versions-page',
  imports: [RouterLink, Callout, ErrorState, List, ListIcon, ListItem, Page, TopAppBar],
  template: `
    <mu-top-app-bar variant="large" title="Versioni del piano" subtitle="Tutte le versioni, dalla più recente" backLink="/plans" />

    <mu-page>
      @if (plansRes.error(); as err) {
        <mu-error-state [error]="err" title="Versioni non disponibili" backLink="/plans" backLabel="Torna ai piani" (retry)="plansRes.reload()" />
      } @else if (plansRes.hasValue() && !rows().length) {
        <mu-callout tone="secondary" icon="info">Nessuna versione: crea il primo piano da «I miei piani».</mu-callout>
      }

      @if (rows().length) {
        <mu-list>
          @for (r of rows(); track r.id) {
            <a
              mu-list-item
              align="top"
              [routerLink]="['/plans/versions', r.id]"
              [headline]="r.title"
              [supporting]="r.story"
              [value]="r.monthly"
              [valueSub]="r.status"
              [valueSubTone]="r.statusTone"
              chevron
            >
              <mu-list-icon leading [icon]="r.icon" [tone]="r.tone" shape="cookie" />
            </a>
          }
        </mu-list>
      }
    </mu-page>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlanVersionsPage {
  protected readonly plansRes = plansResource();

  protected readonly rows = computed(() =>
    (this.plansRes.hasValue() ? this.plansRes.value() : []).map((p) => {
      const status = STATUS_VIEW[p.status];
      const period = versionPeriod(p);
      return {
        id: p.id,
        title: versionTitle(p),
        story: period ? `${versionStory(p)} · ${period}` : versionStory(p),
        monthly: `${formatEuro(p.monthlyAmount)}/mese`,
        status: status.label,
        statusTone: p.status === 'active' ? ('success' as const) : ('variant' as const),
        icon: status.icon,
        tone: status.tone,
      };
    }),
  );
}
