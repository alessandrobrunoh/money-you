import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AuthSession } from '../../data/auth-session';

/** 1.6 Chi usa l'app — pick a household profile, then unlock it with its PIN (1.7). */
@Component({
  selector: 'mu-profile-picker-page',
  imports: [RouterLink, TopAppBar, Page, Card, Avatar, Badge, Callout, ListIcon, Icon],
  templateUrl: './profile-picker-page.html',
  styleUrl: './profile-picker-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfilePickerPage {
  private readonly router = inject(Router);
  protected readonly session = inject(AuthSession);

  protected pick(personId: string): void {
    this.session.select(personId);
    void this.router.navigateByUrl('/unlock');
  }
}
