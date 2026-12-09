import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { Page } from '../../../../shared/ui/page/page';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { DeviceProfiles, lastAccessLabel } from '../../data/device-profiles';

interface PickerProfile {
  key: string;
  name: string;
  initials: string;
  tone: MuTone;
  shape: ShapeName;
  badge: string;
  lastAccess: string;
  current: boolean;
  /** Prefilled on the login form when switching to this person. */
  email?: string;
}

const SHAPES: readonly ShapeName[] = ['cookie', 'flower', 'square', 'gem', 'clover'];
const TONES: readonly MuTone[] = ['primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'neutral'];
const toneOf = (color: string): MuTone => (TONES.includes(color as MuTone) ? (color as MuTone) : 'neutral');

/**
 * 1.6 Chi usa l'app — the profiles of this device: the signed-in person (continues, through the PIN if the app is
 * locked), the household's other people who can sign in, and anyone else who signed in here before. Picking another
 * person signs the current one out and opens the login form with their email prefilled when the device knows it.
 */
@Component({
  selector: 'mu-profile-picker-page',
  imports: [RouterLink, TopAppBar, Page, Card, Avatar, Badge, Callout, ListIcon, Icon],
  templateUrl: './profile-picker-page.html',
  styleUrl: './profile-picker-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfilePickerPage {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly household = inject(HouseholdStore);
  private readonly device = inject(DeviceProfiles);

  protected readonly inviteLink = computed(() => {
    const id = this.session.activeAccountId();
    return id && this.session.can('members.manage', id) ? `/accounts/${id}/invite` : null;
  });

  protected readonly profiles = computed<PickerProfile[]>(() => {
    const me = this.session.me();
    const saved = this.device.list();
    const out: PickerProfile[] = [];
    const seen = new Set<string>();
    if (me) {
      const count = me.accounts.length;
      out.push({
        key: me.person.id,
        name: me.person.displayName,
        initials: me.person.initials,
        tone: toneOf(me.person.color),
        shape: SHAPES[0],
        badge: `${count} ${count === 1 ? 'conto' : 'conti'}`,
        lastAccess: this.session.locked() ? lastAccessLabel(this.device.byPerson(me.person.id)?.lastAccessAt) : 'attivo ora',
        current: true,
      });
      seen.add(me.person.id);
    }
    for (const p of this.household.personRows()) {
      if (!p.hasLogin || seen.has(p.id)) continue;
      const known = saved.find((s) => s.personId === p.id);
      out.push({
        key: p.id,
        name: p.displayName,
        initials: p.initials,
        tone: toneOf(p.color),
        shape: SHAPES[out.length % SHAPES.length],
        badge: this.household.householdName() || 'Famiglia',
        lastAccess: lastAccessLabel(known?.lastAccessAt),
        current: false,
        email: known?.email,
      });
      seen.add(p.id);
    }
    for (const s of saved) {
      if (seen.has(s.personId)) continue;
      out.push({
        key: s.personId,
        name: s.displayName,
        initials: s.initials,
        tone: toneOf(s.color),
        shape: SHAPES[out.length % SHAPES.length],
        badge: 'Questo dispositivo',
        lastAccess: lastAccessLabel(s.lastAccessAt),
        current: false,
        email: s.email,
      });
      seen.add(s.personId);
    }
    return out;
  });

  protected async pick(p: PickerProfile): Promise<void> {
    if (p.current) {
      await this.router.navigateByUrl(this.session.locked() ? '/unlock' : '/home', { replaceUrl: true });
      return;
    }
    await this.session.logout();
    await this.router.navigate(['/login'], { queryParams: p.email ? { email: p.email } : {} });
  }
}
