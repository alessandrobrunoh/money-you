import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { ProgressBar } from '../../../../shared/charts';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Fab } from '../../../../shared/ui/fab/fab';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Shape } from '../../../../shared/ui/shape/shape';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentBDayStrip, DayStripItem } from '../../components/agent-b-day-strip/agent-b-day-strip';
import { AgentApi, valueOr } from '../../data/agent-api';
import type { SettingsDto } from '../../data/agent.dto';
import type { Alarm } from '../../data/agent.models';
import { addDays, isoWithOffset, startOfDay } from '../../data/agent-time';
import { alarmDays, budgetText, toAlarms } from '../../data/agent-view';

interface AlarmRow extends Alarm {
  supporting: string;
}

/** Quiet hours used when switching them back on after they were off (the server's defaults). */
const DEFAULT_QUIET = { from: '22:00', to: '07:00' };

/**
 * 7.10 Sveglie dell'agente: week strip, scheduled wake-ups (tap to move or cancel, FAB to add), limits, quiet
 * hours and the agent's on/off switch (pause/resume).
 */
@Component({
  selector: 'mu-alarms-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TopAppBar,
    IconButton,
    Page,
    AgentBDayStrip,
    SectionHeader,
    List,
    ListItem,
    ListIcon,
    Card,
    ProgressBar,
    Shape,
    Icon,
    Switch,
    Fab,
    BottomSheet,
    TextField,
    Button,
  ],
  templateUrl: './alarms-page.html',
  styleUrl: './alarms-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlarmsPage {
  private readonly agent = inject(AgentApi);

  private readonly range = signal({ from: startOfDay(), to: addDays(startOfDay(), 7) });
  private readonly wakesRes = this.agent.wakes(this.range);
  private readonly hubRes = this.agent.hub();
  private readonly settingsRes = this.agent.settings();

  private readonly alarms = computed(() => toAlarms(valueOr(this.wakesRes, [])));
  private readonly hub = computed(() => valueOr(this.hubRes, null));
  /** Latest settings: the resource, replaced by what a command returned. */
  private readonly savedSettings = signal<SettingsDto | null>(null);
  protected readonly settings = computed(() => this.savedSettings() ?? valueOr(this.settingsRes, null));
  protected readonly isAdmin = this.agent.isAdmin;

  protected readonly limits = computed(() => {
    const s = this.settings();
    const hub = this.hub();
    return {
      wakesToday: hub?.wakesToday ?? 0,
      wakesMax: s?.maxWakesPerDay ?? hub?.maxWakesPerDay ?? 0,
      aiSpend: hub?.budget.spentEur ?? 0,
      aiBudget: hub?.budget.limitEur ?? s?.monthlyBudgetEur ?? 0,
      quietFrom: s?.quietFrom ?? '',
      quietTo: s?.quietTo ?? '',
    };
  });
  protected readonly aiSpendText = computed(() => budgetText(this.limits().aiSpend, this.limits().aiBudget));
  protected readonly quiet = computed(() => {
    const s = this.settings();
    return !!s && s.quietFrom !== s.quietTo;
  });
  protected readonly active = computed(() => !(this.settings()?.paused ?? false));
  /** Switch states: follow the settings, flipped while a change is in flight and snapped back if it fails. */
  protected readonly quietSwitch = linkedSignal(() => this.quiet());
  protected readonly activeSwitch = linkedSignal(() => this.active());
  protected readonly settingsBusy = signal(false);
  protected readonly settingsError = signal<string | null>(null);

  private readonly dayList = alarmDays();
  protected readonly days = computed<DayStripItem[]>(() =>
    this.dayList.map((d) => ({ ...d, count: this.alarms().filter((a) => a.day === d.offset).length })),
  );

  protected readonly selected = signal(0);

  protected readonly dayTitle = computed(() => {
    const d = this.dayList[this.selected()];
    return d.offset === 0 ? 'Oggi' : d.offset === 1 ? 'Domani' : `${d.dowLong} ${d.date}`;
  });

  protected readonly dayAlarms = computed(() => this.rows(this.alarms().filter((a) => a.day === this.selected()), false));
  protected readonly nextAlarms = computed(() => this.rows(this.alarms().filter((a) => a.day > this.selected()), true));

  private rows(alarms: readonly Alarm[], withDay: boolean): AlarmRow[] {
    // "martedì 8, 07:00", not "Mar 07:00" (Tuesday or March? A9).
    const when = (a: Alarm) => {
      const d = this.dayList[a.day];
      return withDay ? `${d.dowLong} ${d.date}, ${a.time}` : a.time;
    };
    return alarms.map((a) => ({ ...a, supporting: `${when(a)} · ${a.detail}` }));
  }

  // ---------- wake sheet (new / move / cancel) ----------

  protected readonly sheetOpen = signal(false);
  protected readonly editing = signal<Alarm | null>(null);
  protected readonly draftLabel = signal('');
  protected readonly draftTime = signal('');
  protected readonly sheetBusy = signal(false);
  protected readonly sheetError = signal<string | null>(null);

  protected startNew(): void {
    this.editing.set(null);
    this.draftLabel.set('');
    this.draftTime.set('09:00');
    this.sheetError.set(null);
    this.sheetOpen.set(true);
  }

  protected startEdit(a: Alarm): void {
    this.editing.set(a);
    this.draftLabel.set(a.label);
    this.draftTime.set(a.time);
    this.sheetError.set(null);
    this.sheetOpen.set(true);
  }

  /** New manual wake on the selected day, or move / rename the edited one in place (`PATCH /agent/wakes/{id}`). */
  protected async saveWake(): Promise<void> {
    const label = this.draftLabel().trim();
    const old = this.editing();
    const at = this.timeOn(old ? new Date(old.scheduledAt) : addDays(startOfDay(), this.selected()));
    if (!label || !at || this.sheetBusy()) return;
    if (!old) {
      await this.sheetAction(async () => {
        await this.agent.createWake({ label, scheduledAt: isoWithOffset(at), kind: 'manual' });
      });
      return;
    }
    const was = new Date(old.scheduledAt);
    const moved = at.getHours() !== was.getHours() || at.getMinutes() !== was.getMinutes();
    const renamed = label !== old.label;
    if (!moved && !renamed) {
      this.sheetOpen.set(false);
      return;
    }
    await this.sheetAction(async () => {
      await this.agent.updateWake(old.id, {
        ...(renamed ? { label } : {}),
        ...(moved ? { scheduledAt: isoWithOffset(at) } : {}),
      });
    });
  }

  protected async cancelWake(): Promise<void> {
    const old = this.editing();
    if (!old || this.sheetBusy()) return;
    await this.sheetAction(() => this.agent.cancelWake(old.id));
  }

  private async sheetAction(action: () => Promise<void>): Promise<void> {
    this.sheetBusy.set(true);
    this.sheetError.set(null);
    try {
      await action();
      this.sheetOpen.set(false);
      this.wakesRes.reload();
      this.hubRes.reload();
    } catch (err) {
      this.sheetError.set(errorMessage(err));
    } finally {
      this.sheetBusy.set(false);
    }
  }

  /** `draftTime` (`HH:MM`) on the day of `day`, or null when invalid. */
  private timeOn(day: Date): Date | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(this.draftTime().trim());
    if (!m) return null;
    const d = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(m[1]), Number(m[2]));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // ---------- settings ----------

  protected async setActive(on: boolean): Promise<void> {
    if (on === this.active()) return;
    this.activeSwitch.set(on);
    const ok = await this.settingsAction(() => (on ? this.agent.resume() : this.agent.pause()));
    if (!ok) this.activeSwitch.set(!on);
  }

  protected async setQuiet(on: boolean): Promise<void> {
    const s = this.settings();
    if (!s || on === this.quiet()) return;
    this.quietSwitch.set(on);
    let ok: boolean;
    if (on) {
      const from = this.lastQuiet?.from ?? DEFAULT_QUIET.from;
      const to = this.lastQuiet?.to ?? DEFAULT_QUIET.to;
      ok = await this.settingsAction(() => this.agent.updateSettings({ quietFrom: from, quietTo: to }));
    } else {
      this.lastQuiet = { from: s.quietFrom, to: s.quietTo };
      // Equal bounds switch quiet hours off.
      ok = await this.settingsAction(() => this.agent.updateSettings({ quietFrom: s.quietFrom, quietTo: s.quietFrom }));
    }
    if (!ok) this.quietSwitch.set(!on);
  }

  private lastQuiet: { from: string; to: string } | null = null;

  protected readonly quietOpen = signal(false);
  protected readonly draftFrom = signal('');
  protected readonly draftTo = signal('');

  protected editQuiet(): void {
    if (!this.isAdmin()) return;
    const s = this.settings();
    this.draftFrom.set(s && this.quiet() ? s.quietFrom : DEFAULT_QUIET.from);
    this.draftTo.set(s && this.quiet() ? s.quietTo : DEFAULT_QUIET.to);
    this.settingsError.set(null);
    this.quietOpen.set(true);
  }

  protected async saveQuiet(): Promise<void> {
    const ok = await this.settingsAction(() =>
      this.agent.updateSettings({ quietFrom: this.draftFrom().trim(), quietTo: this.draftTo().trim() }),
    );
    if (ok) this.quietOpen.set(false);
  }

  private async settingsAction(action: () => Promise<SettingsDto>): Promise<boolean> {
    if (this.settingsBusy()) return false;
    this.settingsBusy.set(true);
    this.settingsError.set(null);
    try {
      this.savedSettings.set(await action());
      this.hubRes.reload();
      return true;
    } catch (err) {
      this.settingsError.set(errorMessage(err));
      return false;
    } finally {
      this.settingsBusy.set(false);
    }
  }
}
