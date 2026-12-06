import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { errorMessage } from '../../../../core/api/api-error';
import { ProgressBar } from '../../../../shared/charts';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { StatGrid } from '../../../../shared/ui/stat-tile/stat-grid';
import { StatTile } from '../../../../shared/ui/stat-tile/stat-tile';
import { TextField } from '../../../../shared/ui/text-field/text-field';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AgentApi, valueOr } from '../../data/agent-api';
import type { MemoryEntry } from '../../data/agent.models';
import { toMemoryEntries, toPredictions } from '../../data/agent-view';

const INTRO = 'Prima di ogni report rilegge i precedenti e questa memoria. Puoi correggere o cancellare tutto.';

/** 7.12 Memoria agente: what the agent remembers, editable, with a "forget everything" action. */
@Component({
  selector: 'mu-agent-memory-page',
  imports: [
    NgTemplateOutlet,
    TopAppBar,
    IconButton,
    Page,
    Card,
    ListIcon,
    StatGrid,
    StatTile,
    SectionHeader,
    List,
    ListItem,
    Icon,
    ProgressBar,
    BottomActions,
    Button,
    BottomSheet,
    TextField,
    Callout,
  ],
  templateUrl: './agent-memory-page.html',
  styleUrl: './agent-memory-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentMemoryPage {
  private readonly agent = inject(AgentApi);

  protected readonly intro = INTRO;

  private readonly memoryRes = this.agent.memory();
  private readonly predictionsRes = this.agent.predictions('pending');

  private readonly entries = computed(() => toMemoryEntries(valueOr(this.memoryRes, [])));
  protected readonly preferences = computed(() => this.entries().filter((e) => e.kind === 'preference'));
  protected readonly patterns = computed(() => this.entries().filter((e) => e.kind === 'pattern'));
  protected readonly facts = computed(() => this.entries().filter((e) => e.kind === 'fact'));
  protected readonly predictions = computed(() => toPredictions(valueOr(this.predictionsRes, null)));

  protected readonly loaded = computed(() => this.memoryRes.hasValue());
  protected readonly isEmpty = computed(() => this.loaded() && !this.entries().length && !this.predictions().length);
  protected readonly anyDeletable = computed(() => this.entries().some((e) => e.deletable));

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  // Edit sheet
  protected readonly editOpen = signal(false);
  protected readonly editTarget = signal<MemoryEntry | null>(null);
  protected readonly draft = signal('');

  // Confirm sheet
  protected readonly confirmOpen = signal(false);
  /** What "Cancella tutta la memoria" removed, so "Annulla" can write it back. */
  private readonly cleared = signal<readonly MemoryEntry[]>([]);
  protected readonly canRestore = computed(() => this.cleared().length > 0);

  protected startEdit(entry: MemoryEntry): void {
    this.editTarget.set(entry);
    this.draft.set(entry.text);
    this.error.set(null);
    this.editOpen.set(true);
  }

  /** The API has no update: a corrected entry is saved as a new one written by the person, then the old one goes. */
  protected async saveEdit(): Promise<void> {
    const target = this.editTarget();
    const text = this.draft().trim();
    if (!target?.deletable || !text) return;
    if (text === target.text) {
      this.editOpen.set(false);
      return;
    }
    await this.mutate(async () => {
      await this.agent.createMemory({ kind: target.kind, text, scope: target.scope });
      await this.agent.deleteMemory(target.id);
      this.editOpen.set(false);
    });
  }

  protected async forget(): Promise<void> {
    const target = this.editTarget();
    if (!target?.deletable) return;
    await this.mutate(async () => {
      await this.agent.deleteMemory(target.id);
      this.editOpen.set(false);
    });
  }

  /** Deletes every entry the person may delete. Open predictions stay: the API has no way to drop them. */
  protected async clearAll(): Promise<void> {
    const removable = this.entries().filter((e) => e.deletable);
    await this.mutate(async () => {
      const done: MemoryEntry[] = [];
      try {
        for (const e of removable) {
          await this.agent.deleteMemory(e.id);
          done.push(e);
        }
      } finally {
        this.cleared.set(done);
      }
      this.confirmOpen.set(false);
    });
  }

  protected async restore(): Promise<void> {
    const entries = this.cleared();
    await this.mutate(async () => {
      for (const e of entries) await this.agent.createMemory({ kind: e.kind, text: e.text, scope: e.scope });
      this.cleared.set([]);
    });
  }

  private async mutate(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
      this.memoryRes.reload();
    }
  }
}
