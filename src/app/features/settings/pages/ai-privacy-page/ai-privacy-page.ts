import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { SecuritySettingsStore } from '../../data/security-settings-store';
import { AI_MODES, AI_PERMISSIONS } from '../../data/settings.mock';

/** 1.10 AI e privacy — where the model runs, what the agent may do, activity log. */
@Component({
  selector: 'mu-ai-privacy-page',
  imports: [RouterLink, TopAppBar, Page, SectionHeader, RadioGroup, RadioCard, List, ListItem, ListIcon, Button, BottomActions],
  templateUrl: './ai-privacy-page.html',
  styleUrl: './ai-privacy-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiPrivacyPage {
  protected readonly settings = inject(SecuritySettingsStore);
  protected readonly modes = AI_MODES;
  protected readonly permissions = AI_PERMISSIONS;

  protected readonly activitySummary = computed(() => {
    const { requests, approved } = this.settings.aiActivity();
    if (!requests) return 'Nessuna richiesta';
    return `${requests} ${requests === 1 ? 'richiesta' : 'richieste'} · ${approved} ${approved === 1 ? 'modifica approvata' : 'modifiche approvate'}`;
  });

  protected readonly historyCleared = computed(() => this.settings.aiActivity().requests === 0);
}
