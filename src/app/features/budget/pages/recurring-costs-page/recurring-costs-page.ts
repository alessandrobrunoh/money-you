import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { ChartSegment, Legend, LegendItem, StackedBar } from '../../../../shared/charts';
import { EuroPipe, formatEuro } from '../../../../shared/format';
import { ButtonGroup, ButtonGroupOption } from '../../../../shared/ui/button-group/button-group';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { Menu, MenuItem } from '../../../../shared/ui/menu/menu';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { LoanDeleteSheet } from '../../components/loan-delete-sheet/loan-delete-sheet';
import { LoanSheet } from '../../components/loan-sheet/loan-sheet';
import { BudgetApi } from '../../data/budget-api';
import { CostGroup, LoanDto, RecurringCostDto } from '../../data/budget.dto';
import {
  FREQUENCY_LABEL,
  capitalize,
  formatDayMonth,
  formatMonthYear,
  joinIt,
  monthName,
  nextDueDate,
  shapeAt,
} from '../../data/budget-format';
import { RecurringCostSheet } from './recurring-cost-sheet';

type CostFrequency = 'monthly' | 'yearly';
type RowAction = 'open' | 'edit' | 'delete';
type RecurringFilter = 'monthly' | 'yearly' | 'all';

interface RecurringCost {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  /** € per payment for monthly costs, € per year for the others. */
  readonly amount: number;
  readonly frequency: CostFrequency;
  readonly shape: ShapeName;
  /** Loan detail route, for loan instalments. */
  readonly link?: string;
  /** The loan the instalment belongs to: edit and delete act on the loan. */
  readonly loan?: LoanDto;
  readonly dto: RecurringCostDto;
}

interface GroupMeta {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  /** Category colour (token). Icon background is this colour at 20%. */
  readonly color: string;
  /** "Dove vanno" colour. */
  readonly mixColor: string;
}

/** Display groups, in the mockup order (Casa, Prestiti, Tasse, Abbonamenti), then the rest. */
const GROUPS: readonly GroupMeta[] = [
  { id: 'casa', title: 'Casa', icon: 'home', color: 'var(--mu-primary)', mixColor: 'var(--mu-primary)' },
  { id: 'prestiti', title: 'Prestiti', icon: 'directions_car', color: 'var(--mu-tertiary)', mixColor: 'var(--mu-tertiary)' },
  { id: 'tasse', title: 'Tasse', icon: 'account_balance', color: 'var(--mu-amber)', mixColor: 'var(--mu-amber)' },
  { id: 'abbonamenti', title: 'Abbonamenti', icon: 'subscriptions', color: 'var(--mu-secondary)', mixColor: 'var(--mu-primary-light)' },
  { id: 'investimenti', title: 'Investimenti', icon: 'trending_up', color: 'var(--mu-success)', mixColor: 'var(--mu-success)' },
  { id: 'altro', title: 'Altro', icon: 'more_horiz', color: 'var(--mu-outline)', mixColor: 'var(--mu-outline)' },
];

/** API cost group → display group (the mockup puts bills and home insurance under "Casa"). */
const GROUP_OF: Record<CostGroup, string> = {
  home: 'casa',
  utilities: 'casa',
  insurance: 'casa',
  loans: 'prestiti',
  taxes: 'tasse',
  subscriptions: 'abbonamenti',
  investing: 'investimenti',
  other: 'altro',
};

interface GroupView {
  readonly group: GroupMeta;
  readonly items: readonly RecurringCost[];
  readonly badge: string;
  /** Monthly-equivalent total, for the "Dove vanno" bar. */
  readonly monthly: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** "Il 1° di ogni mese", "Annuale · marzo", "Giugno e novembre", "38 rate restanti su 60 · fino a gen 2030". */
function detailOf(c: RecurringCostDto, loan: LoanDto | undefined): string {
  if (loan) {
    const end = loan.lastDueDate ? ` · fino a ${formatMonthYear(loan.lastDueDate)}` : '';
    return `${loan.remainingInstalments} rate restanti su ${loan.instalments}${end}`;
  }
  let text: string;
  if (c.frequency === 'monthly') text = c.dueDay ? `${c.dueDay === 1 ? 'Il 1°' : `Il ${c.dueDay}`} di ogni mese` : 'Mensile';
  else if (c.frequency === 'annual') text = `Annuale · ${monthName(c.dueMonths[0] ?? 1)}`;
  else if (c.frequency === 'semiannual') text = capitalize(joinIt(c.dueMonths.map(monthName)));
  else text = FREQUENCY_LABEL[c.frequency];
  if (c.isEstimate) text += ' · stima';
  if (!c.active) text += ' · in pausa';
  return text;
}

/** 5.2 Costi ricorrenti — monthly / yearly recurring costs grouped by kind. */
@Component({
  selector: 'mu-recurring-costs-page',
  imports: [
    ButtonGroup,
    Callout,
    Card,
    EuroPipe,
    Fab,
    IconButton,
    Legend,
    List,
    ListIcon,
    ListItem,
    LoanDeleteSheet,
    LoanSheet,
    Menu,
    Page,
    RecurringCostSheet,
    RouterLink,
    SectionHeader,
    StackedBar,
    TopAppBar,
  ],
  templateUrl: './recurring-costs-page.html',
  styleUrl: './recurring-costs-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecurringCostsPage {
  private readonly data = inject(BudgetApi);
  private readonly router = inject(Router);
  private readonly snackbar = inject(Snackbar);

  constructor() {
    this.data.use('recurring', 'loans');
  }

  protected readonly canEdit = this.data.canEdit;
  protected readonly loadError = computed(() => (this.data.recurringError() ? errorMessage(this.data.recurringError()) : ''));
  protected readonly empty = computed(() => !this.data.recurringLoading() && !this.loadError() && this.data.recurring().length === 0);

  protected readonly filterOptions: ButtonGroupOption<RecurringFilter>[] = [
    { value: 'monthly', label: 'Mensili' },
    { value: 'yearly', label: 'Annuali' },
    { value: 'all', label: 'Tutti' },
  ];
  protected readonly filter = signal<RecurringFilter>('all');

  private readonly costs = computed<RecurringCost[]>(() => {
    const loans = new Map(this.data.loans().map((l) => [l.id, l]));
    return this.data.recurring().map((c, i) => {
      const loan = c.loanId ? loans.get(c.loanId) : undefined;
      const frequency: CostFrequency = c.frequency === 'monthly' ? 'monthly' : 'yearly';
      return {
        id: c.id,
        label: c.label,
        detail: detailOf(c, loan),
        amount: frequency === 'monthly' ? c.amount : c.yearlyTotal,
        frequency,
        shape: shapeAt(i),
        link: c.loanId ? `/budget/loans/${c.loanId}` : undefined,
        loan,
        dto: c,
      };
    });
  });
  /** Inactive costs are listed but never counted. */
  private readonly activeCosts = computed(() => this.costs().filter((c) => c.dto.active));

  protected readonly groups = computed<GroupView[]>(() => {
    const f = this.filter();
    const all = this.costs();
    return GROUPS.map((group) => {
      const inGroup = all.filter((c) => GROUP_OF[c.dto.costGroup] === group.id);
      const items = f === 'all' ? inGroup : inGroup.filter((c) => c.frequency === f);
      const counted = items.filter((c) => c.dto.active);
      let badge: string;
      let monthly: number;
      if (f === 'all') {
        monthly = counted.reduce((s, c) => s + c.dto.monthlyEquivalent, 0);
        // A group with only yearly costs reads better per year ("Tasse € 3.120/anno").
        const perYear = counted.length > 0 && counted.every((c) => c.frequency === 'yearly');
        badge = perYear ? formatEuro(monthly * 12, { per: 'anno' }) : formatEuro(monthly, { per: 'mese' });
      } else if (f === 'monthly') {
        monthly = counted.reduce((s, c) => s + c.amount, 0);
        badge = formatEuro(monthly, { per: 'mese' });
      } else {
        const yearly = counted.reduce((s, c) => s + c.amount, 0);
        monthly = yearly / 12;
        badge = formatEuro(yearly, { per: 'anno' });
      }
      return { group, items, badge, monthly };
    }).filter((g) => g.items.length > 0);
  });

  protected readonly totals = computed(() => {
    const f = this.filter();
    const active = this.activeCosts();
    if (f === 'all') {
      return {
        monthly: round2(active.reduce((s, c) => s + c.dto.monthlyEquivalent, 0)),
        yearly: round2(active.reduce((s, c) => s + c.dto.yearlyTotal, 0)),
      };
    }
    if (f === 'monthly') {
      const monthly = active.filter((c) => c.frequency === 'monthly').reduce((s, c) => s + c.amount, 0);
      return { monthly, yearly: monthly * 12 };
    }
    const yearly = active.filter((c) => c.frequency === 'yearly').reduce((s, c) => s + c.amount, 0);
    return { monthly: Math.round(yearly / 12), yearly };
  });

  protected readonly mix = computed<ChartSegment[]>(() =>
    this.groups().map((g) => ({ value: g.monthly, color: g.group.mixColor, label: g.group.title })),
  );
  protected readonly legend = computed<LegendItem[]>(() =>
    this.groups().map((g) => ({ color: g.group.mixColor, label: g.group.title })),
  );

  /**
   * Next non-monthly cost and the monthly set-aside for all of them, computed client-side from the list
   * (the API has no "next due" endpoint; `/recurring-costs/calendar` is per year).
   */
  protected readonly nextCost = computed(() => {
    const yearly = this.activeCosts().filter((c) => c.frequency === 'yearly');
    let next: { label: string; amount: number; date: Date } | null = null;
    for (const c of yearly) {
      const date = nextDueDate(c.dto.dueMonths, c.dto.dueDay);
      if (date && (!next || date < next.date)) next = { label: c.label, amount: c.dto.amount, date };
    }
    if (!next) return null;
    const setAsideMonthly = Math.round(yearly.reduce((s, c) => s + c.dto.yearlyTotal, 0) / 12);
    return { label: next.label, amount: next.amount, date: formatDayMonth(next.date), setAsideMonthly };
  });

  protected amountLabel(item: RecurringCost): string {
    return item.frequency === 'yearly' ? formatEuro(item.amount, { per: 'anno' }) : formatEuro(item.amount);
  }

  // ---------- create / edit ----------

  protected readonly sheetOpen = signal(false);
  protected readonly editing = signal<RecurringCostDto | null>(null);

  protected openNew(): void {
    this.editing.set(null);
    this.sheetOpen.set(true);
  }

  protected openEdit(item: RecurringCost): void {
    this.editing.set(item.dto);
    this.sheetOpen.set(true);
  }

  // ---------- row menu: edit / delete ----------

  protected readonly costMenu: MenuItem<RowAction>[] = [
    { value: 'edit', label: 'Modifica', icon: 'edit' },
    { value: 'delete', label: 'Elimina', icon: 'delete', danger: true },
  ];
  protected readonly loanMenu: MenuItem<RowAction>[] = [
    { value: 'open', label: 'Apri prestito', icon: 'open_in_new' },
    { value: 'edit', label: 'Modifica prestito', icon: 'edit' },
    { value: 'delete', label: 'Elimina prestito', icon: 'delete', danger: true },
  ];
  protected readonly loanEditOpen = signal(false);
  protected readonly loanDeleteOpen = signal(false);
  protected readonly loanTarget = signal<LoanDto | null>(null);

  protected onRowMenu(item: RecurringCost, action: RowAction): void {
    if (item.loan) {
      this.loanTarget.set(item.loan);
      if (action === 'open') void this.router.navigateByUrl(item.link!);
      else if (action === 'edit') this.loanEditOpen.set(true);
      else this.loanDeleteOpen.set(true);
      return;
    }
    if (action === 'edit') this.openEdit(item);
    else if (action === 'delete') void this.removeCost(item.dto);
  }

  /** Deletes straight away and offers "Annulla" (the cost is saved again with the same fields). */
  private async removeCost(cost: RecurringCostDto): Promise<void> {
    try {
      const restore = await this.data.deleteRecurringWithUndo(cost);
      this.snackbar.show(`«${cost.label}» eliminato`, {
        action: 'Annulla',
        onAction: () => void restore().catch(() => this.snackbar.show('Non è stato possibile ripristinare il costo')),
      });
    } catch (err) {
      this.snackbar.show(errorMessage(err));
    }
  }
}
