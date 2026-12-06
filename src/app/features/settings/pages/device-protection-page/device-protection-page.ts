import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomActions } from '../../../../shared/ui/bottom-actions/bottom-actions';
import { Button } from '../../../../shared/ui/button/button';
import { ButtonGroup } from '../../../../shared/ui/button-group/button-group';
import { Card } from '../../../../shared/ui/card/card';
import { List } from '../../../../shared/ui/list/list';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { Switch } from '../../../../shared/ui/switch/switch';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { SecuritySettingsStore } from '../../data/security-settings-store';
import { LOCK_OPTIONS } from '../../data/settings.mock';

/** 1.9 Protezione dispositivo — auto-lock, defences and connected devices. */
@Component({
  selector: 'mu-device-protection-page',
  imports: [TopAppBar, Page, Card, ButtonGroup, SectionHeader, List, ListItem, ListIcon, Switch, Badge, Button, BottomActions],
  templateUrl: './device-protection-page.html',
  styleUrl: './device-protection-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeviceProtectionPage {
  private readonly router = inject(Router);
  protected readonly settings = inject(SecuritySettingsStore);
  protected readonly lockOptions = LOCK_OPTIONS;

  /** Stolen phone: drop every other session and sign out of this one. */
  protected disconnectAll(): void {
    this.settings.disconnectOthers();
    void this.router.navigateByUrl('/login');
  }
}
