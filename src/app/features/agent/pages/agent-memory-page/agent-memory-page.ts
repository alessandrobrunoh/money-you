import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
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
import {
  MEMORY_INTRO,
  MEMORY_PATTERNS,
  MEMORY_PREDICTIONS,
  MEMORY_PREFERENCES,
  MemoryEntry,
  OpenPrediction,
} from '../../data/agent-b-memory.mock';

type MemoryKind = 'preferences' | 'patterns';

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
  protected readonly intro = MEMORY_INTRO;

  protected readonly preferences = signal<readonly MemoryEntry[]>(MEMORY_PREFERENCES);
  protected readonly patterns = signal<readonly MemoryEntry[]>(MEMORY_PATTERNS);
  protected readonly predictions = signal<readonly OpenPrediction[]>(MEMORY_PREDICTIONS);

  protected readonly isEmpty = computed(
    () => !this.preferences().length && !this.patterns().length && !this.predictions().length,
  );

  // Edit sheet
  protected readonly editOpen = signal(false);
  protected readonly editTarget = signal<{ kind: MemoryKind; id: string } | null>(null);
  protected readonly draft = signal('');

  // Confirm sheet
  protected readonly confirmOpen = signal(false);

  protected startEdit(kind: MemoryKind, entry: MemoryEntry): void {
    this.editTarget.set({ kind, id: entry.id });
    this.draft.set(entry.text);
    this.editOpen.set(true);
  }

  protected saveEdit(): void {
    const target = this.editTarget();
    const text = this.draft().trim();
    if (target && text) {
      this.listOf(target.kind).update((l) => l.map((e) => (e.id === target.id ? { ...e, text, source: 'Corretta da te · ora' } : e)));
    }
    this.editOpen.set(false);
  }

  protected forget(): void {
    const target = this.editTarget();
    if (target) this.listOf(target.kind).update((l) => l.filter((e) => e.id !== target.id));
    this.editOpen.set(false);
  }

  protected clearAll(): void {
    this.preferences.set([]);
    this.patterns.set([]);
    this.predictions.set([]);
    this.confirmOpen.set(false);
  }

  protected restore(): void {
    this.preferences.set(MEMORY_PREFERENCES);
    this.patterns.set(MEMORY_PATTERNS);
    this.predictions.set(MEMORY_PREDICTIONS);
  }

  private listOf(kind: MemoryKind) {
    return kind === 'preferences' ? this.preferences : this.patterns;
  }
}
