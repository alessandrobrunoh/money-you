import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HouseholdStore } from '../../../../core/data/household-store';
import { Callout } from '../../../../shared/ui/callout/callout';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { ProtectionStatusCard } from '../../components/protection-status-card/protection-status-card';
import { SecuritySettingsStore } from '../../data/security-settings-store';

/** 1.8 Sicurezza e privacy — access, privacy and data protection toggles. */
@Component({
  selector: 'mu-security-page',
  imports: [RouterLink, TopAppBar, Page, SectionHeader, List, ListItem, ListIcon, Switch, Callout, ProtectionStatusCard],
  templateUrl: './security-page.html',
  styleUrl: './security-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SecurityPage {
  protected readonly settings = inject(SecuritySettingsStore);
  protected readonly household = inject(HouseholdStore);
}
