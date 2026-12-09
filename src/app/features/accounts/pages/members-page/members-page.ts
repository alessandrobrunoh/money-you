import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../../../core/api/api-error';
import { Permission, ROLE_LABEL, Role } from '../../../../core/api/models';
import { SessionService } from '../../../../core/auth/session';
import { HouseholdStore } from '../../../../core/data/household-store';
import { ChartSegment, StackedBar } from '../../../../shared/charts';
import { formatEuro } from '../../../../shared/format';
import { Avatar } from '../../../../shared/ui/avatar/avatar';
import { Badge } from '../../../../shared/ui/badge/badge';
import { BottomSheet } from '../../../../shared/ui/bottom-sheet/bottom-sheet';
import { Button } from '../../../../shared/ui/button/button';
import { Card } from '../../../../shared/ui/card/card';
import { Icon } from '../../../../shared/ui/icon/icon';
import { IconButton } from '../../../../shared/ui/icon-button/icon-button';
import { List } from '../../../../shared/ui/list/list';
import { ListIcon } from '../../../../shared/ui/list/list-icon';
import { ListItem } from '../../../../shared/ui/list/list-item';
import { Page } from '../../../../shared/ui/page/page';
import { RadioCard } from '../../../../shared/ui/radio/radio-card';
import { RadioGroup } from '../../../../shared/ui/radio/radio-group';
import { SectionHeader } from '../../../../shared/ui/section-header/section-header';
import { ShapeName } from '../../../../shared/ui/shape/shape-paths';
import { Slider } from '../../../../shared/ui/slider/slider';
import { Switch } from '../../../../shared/ui/switch/switch';
import { MuTone } from '../../../../shared/ui/tone/tone';
import { TopAppBar } from '../../../../shared/ui/top-app-bar/top-app-bar';
import { AccountsApi, Outcome } from '../../data/accounts-api';
import { ApprovalDto, InvitationDto, MemberDto } from '../../data/accounts.dto';
import {
  PERMISSION_ROWS,
  PERSON_SHAPES,
  ROLE_DESCRIPTION,
  approvalTitle,
  assignableRoles,
  expiresIn,
  formatDayMonth,
  invitationRoleLabel,
  strongColor,
  toneOf,
} from '../../data/accounts.config';
import { StrongAuthSheet } from '../../../../shared/ui/strong-auth-sheet/strong-auth-sheet';
import { Callout } from '../../../../shared/ui/callout/callout';
import { Snackbar } from '../../../../shared/ui/snackbar/snackbar';

interface MemberView {
  dto: MemberDto;
  name: string;
  initials: string;
  shape: ShapeName;
  tone: MuTone;
  filled: boolean;
  role: string;
  /** Share or access note under the role ("50%", "fino al 30 giu"). */
  note: string;
  /** The caller may change this member's role and permissions or remove them. */
  manageable: boolean;
}

interface PermissionView {
  id: Permission | 'personal';
  icon: string;
  headline: string;
  supporting?: string;
  enabled: boolean;
}

/** A change sent from this screen that now waits for the other holders (202). */
interface PendingNotice {
  id: string;
  /** Approval action, e.g. `account.close`. */
  action: string;
  title: string;
  detail: string;
}

/**
 * 8.4 Membri e permessi — members (`/members`), pending invitations (revocable), the permission switches of one
 * member (grant overrides), ownership shares (`/shares`) and closing the account. Tapping a member opens a sheet to
 * change their role or remove them. Writes that restrict another holder, change shares or close a shared account
 * need strong auth and may come back as an approval request (202): the screen then shows it as waiting.
 *
 * This is the account's management screen for every kind of account: Home's profile menu, the account switcher's
 * "Gestisci" and the family view link here. Back goes where the person came from.
 */
@Component({
  selector: 'mu-members-page',
  imports: [
    RouterLink, TopAppBar, Page, Card, Avatar, Badge, Icon, Button, SectionHeader, List, ListItem, ListIcon,
    Switch, StackedBar, Slider, BottomSheet, RadioGroup, RadioCard, StrongAuthSheet, Callout,
  ],
  templateUrl: './members-page.html',
  styleUrl: './members-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MembersPage {
  private readonly household = inject(HouseholdStore);
  private readonly session = inject(SessionService);
  private readonly api = inject(AccountsApi);
  private readonly router = inject(Router);
  private readonly snackbar = inject(Snackbar);
  private readonly auth = viewChild.required(StrongAuthSheet);

  /** Route param `:id` (account UUID). */
  readonly id = input<string>();

  private readonly account = computed(() => this.household.accountRows().find((a) => a.id === this.id()));
  protected readonly title = computed(() => this.account()?.name ?? '');
  protected readonly subtitle = computed(() => {
    const n = this.members().length;
    if (!n) return '';
    const people = n === 1 ? '1 persona' : `${n} persone`;
    return this.closed() ? `${people} · conto chiuso` : people;
  });
  private readonly myRole = computed<Role | undefined>(() => this.account()?.role);
  private readonly isHolder = computed(() => this.myRole() === 'owner' || this.myRole() === 'co_owner');
  protected readonly canManage = computed(() => !!this.id() && this.session.can('members.manage', this.id()));
  protected readonly canClose = computed(
    () => !!this.id() && this.session.can('account.manage', this.id()) && this.account()?.status === 'active',
  );

  private readonly membersRes = this.api.membersResource(() => this.id());
  private readonly sharesRes = this.api.sharesResource(() => this.id());
  private readonly invitationsRes = this.api.invitationsResource(() => this.id());
  /** Requests waiting for the caller's signature and the ones the caller opened (still waiting for others). */
  private readonly approvalsRes = this.api.approvalsResource(() => !!this.id(), 'all');

  protected readonly loading = computed(() => this.membersRes.isLoading() && !this.membersRes.hasValue());
  protected readonly loadError = computed(() => (this.membersRes.error() ? errorMessage(this.membersRes.error()) : null));

  protected reload(): void {
    this.membersRes.reload();
    this.sharesRes.reload();
    this.invitationsRes.reload();
    this.approvalsRes.reload();
  }

  protected readonly members = computed<MemberView[]>(() =>
    (this.membersRes.hasValue() ? this.membersRes.value() : []).map((m, i) => ({
      dto: m,
      name: m.isMe ? `${m.displayName} (tu)` : m.displayName,
      initials: m.initials,
      shape: PERSON_SHAPES[i % PERSON_SHAPES.length]!,
      tone: toneOf(m.color),
      filled: m.role !== 'viewer' && m.role !== 'beneficiary',
      // A viewer who may record deposits is the "Può versare" of the invite screen, not "Sola lettura" (F5).
      role: m.role === 'viewer' && m.permissions.includes('portfolio.write') ? 'Può versare' : ROLE_LABEL[m.role],
      note:
        m.shareBp !== null
          ? `${Math.round(m.shareBp / 100)}%`
          : m.expiresAt
            ? `fino al ${formatDayMonth(new Date(m.expiresAt))}`
            : '',
      // Owners and co-owners manage everyone; other managers (guardians) only viewers.
      manageable: this.canManage() && !m.isMe && (this.isHolder() || m.role === 'viewer'),
    })),
  );

  // ---------- invitations & approvals ----------

  protected readonly invitations = computed(() =>
    (this.invitationsRes.hasValue() ? this.invitationsRes.value() : []).map((i) => ({
      ...i,
      roleLabel: invitationRoleLabel(i.role, i.permissionOverrides),
      expires: expiresIn(i.inviteExpiresAt),
    })),
  );
  protected readonly revoking = signal<string | null>(null);

  /** Requests on this account waiting for the caller's signature. */
  protected readonly toDecide = computed(() =>
    (this.approvalsRes.hasValue() ? this.approvalsRes.value() : [])
      .filter((a) => a.accountId === this.id() && a.myDecision === 'pending')
      .map((a) => ({
        ...a,
        title: approvalTitle(a.action),
        detail: `${a.requestedBy?.displayName ?? 'Un titolare'} chiede la tua firma · ${a.approvals}/${a.minApprovals}`,
      })),
  );
  protected readonly deciding = signal<string | null>(null);
  /** 202s answered on this visit, shown until the server list catches up. */
  private readonly sentNotices = signal<PendingNotice[]>([]);
  /**
   * Requests on this account that the caller opened and that still wait for the other holders. Share changes are
   * left out: the shares card already shows its pending split.
   */
  protected readonly notices = computed<PendingNotice[]>(() => {
    const fromServer = (this.approvalsRes.hasValue() ? this.approvalsRes.value() : [])
      .filter((a) => a.accountId === this.id() && a.myDecision !== 'pending' && a.action !== 'shares.update')
      .map((a) => this.noticeOf(a, waitingFor(a)));
    const seen = new Set(fromServer.map((n) => n.id));
    return [...fromServer, ...this.sentNotices().filter((n) => !seen.has(n.id))];
  });

  // ---------- permissions ----------

  /** Whose permissions are listed: picked by tapping a member; by default the first other holder. */
  protected readonly subjectId = linkedSignal<string | null>(() => {
    const others = this.members().filter((m) => !m.dto.isMe);
    return (others.find((m) => m.dto.isHolder) ?? others[0])?.dto.grantId ?? null;
  });
  protected readonly subject = computed(() => this.members().find((m) => m.dto.grantId === this.subjectId()));

  /** The caller's own personal account in this household, for "Vedere i tuoi conti personali". */
  private readonly myPersonal = computed(() => {
    const account = this.account();
    return this.household
      .accountRows()
      .find(
        (a) =>
          a.kind === 'personal' &&
          a.role === 'owner' &&
          a.householdId === account?.householdId &&
          a.id !== account?.id &&
          a.status === 'active',
      );
  });
  private readonly personalMembersRes = this.api.membersResource(() => {
    const s = this.subject();
    return s && s.dto.personKind === 'adult' ? this.myPersonal()?.id : undefined;
  });
  private readonly personalGrant = computed(() => {
    const s = this.subject();
    const members = this.personalMembersRes.hasValue() ? this.personalMembersRes.value() : [];
    return s ? members.find((m) => m.personId === s.dto.personId) : undefined;
  });

  /** Local copy of the switches, so a refused or pending change can be put back. */
  protected readonly permissions = linkedSignal<PermissionView[]>(() => {
    const s = this.subject()?.dto;
    if (!s) return [];
    // A read-only person can be allowed to record deposits, but plan and agent powers belong to a holder role:
    // don't offer them as switches next to "Sola lettura" unless they were already granted (F5).
    const readOnly = s.role === 'viewer' || s.role === 'beneficiary';
    const rows: PermissionView[] = PERMISSION_ROWS.map((r) => ({
      ...r,
      supporting:
        r.id === 'portfolio.write' && s.approvalThreshold !== null
          ? `Oltre ${formatEuro(s.approvalThreshold)} serve la tua conferma`
          : r.supporting,
      enabled: s.permissions.includes(r.id),
    })).filter((r) => !readOnly || r.enabled || r.id === 'balance.view' || r.id === 'portfolio.write');
    const personal = this.myPersonal();
    if (personal && s.personKind === 'adult') {
      rows.push({
        id: 'personal',
        icon: 'lock',
        headline: `Vedere il tuo conto ${personal.name}`,
        supporting: 'Un altro conto, in sola lettura',
        enabled: !!this.personalGrant(),
      });
    }
    return rows;
  });
  protected readonly savingPermission = signal(false);

  // ---------- shares ----------

  protected readonly shareRows = computed(() =>
    (this.sharesRes.hasValue() ? this.sharesRes.value().shares : []).map((s) => ({
      ...s,
      name: s.displayName,
      pct: Math.round(s.shareBp / 100),
      color: strongColor(s.color),
    })),
  );
  protected readonly sharesPending = computed(() => (this.sharesRes.hasValue() ? this.sharesRes.value().pending : null));
  /** The slider edits a two-way split; ownership is decided by owners and co-owners. */
  protected readonly canEditShares = computed(
    () => this.isHolder() && this.shareRows().length === 2 && !this.sharesPending(),
  );
  /** First owner's share in %, the second gets the rest. */
  protected readonly firstShare = linkedSignal(() => this.shareRows()[0]?.pct ?? 50);
  protected readonly editingShares = signal(false);
  protected readonly savingShares = signal(false);
  protected readonly shares = computed(() => {
    const rows = this.shareRows();
    if (rows.length !== 2) return rows;
    const first = this.firstShare();
    return [
      { ...rows[0]!, pct: first },
      { ...rows[1]!, pct: 100 - first },
    ];
  });
  protected readonly shareSegments = computed<ChartSegment[]>(() =>
    this.shares().map((s) => ({ value: s.pct, color: s.color, label: s.name })),
  );
  protected readonly pct = (v: number) => `${v}%`;

  // ---------- member sheet ----------

  protected readonly sheetMember = signal<MemberView | null>(null);
  protected readonly sheetOpen = computed(() => this.sheetMember() !== null);
  protected readonly roleDraft = linkedSignal<Role | null>(() => this.sheetMember()?.dto.role ?? null);
  protected readonly roleOptions = computed(() => {
    const member = this.sheetMember();
    const kind = this.account()?.kind ?? 'personal';
    const roles = assignableRoles(kind).filter((r) => this.isHolder() || r === 'viewer');
    if (member && !roles.includes(member.dto.role)) roles.unshift(member.dto.role);
    return roles.map((r) => ({ value: r, headline: ROLE_LABEL[r], description: ROLE_DESCRIPTION[r] }));
  });
  protected readonly savingMember = signal(false);

  // ---------- close ----------

  protected readonly closeOpen = signal(false);
  protected readonly closing = signal(false);
  protected readonly closeError = signal<string | null>(null);
  protected readonly closed = computed(() => this.account()?.status === 'closed');
  /** A close request on this account already waits for signatures (the caller's or someone else's). */
  protected readonly closePending = computed(
    () =>
      this.notices().some((n) => n.action === 'account.close') || this.toDecide().some((a) => a.action === 'account.close'),
  );
  /** Holders other than the caller: with any, closing becomes a request they must sign. */
  protected readonly otherHolders = computed(() => this.members().filter((m) => m.dto.isHolder && !m.dto.isMe));
  protected readonly cosignNote = computed(() => {
    const names = this.otherHolders().map((m) => m.dto.displayName);
    if (!names.length) return '';
    const who = names.length === 1 ? `${names[0]} deve` : `${names.slice(0, -1).join(', ')} e ${names.at(-1)} devono`;
    return `${who} confermare entro 14 giorni: fino ad allora il conto resta aperto.`;
  });

  protected readonly error = signal<string | null>(null);

  // ---------- actions ----------

  protected openMember(m: MemberView): void {
    this.subjectId.set(m.dto.grantId);
    if (m.manageable) this.sheetMember.set(m);
  }

  protected async setPermission(row: PermissionView, enabled: boolean): Promise<void> {
    const subject = this.subject()?.dto;
    const id = this.id();
    if (!subject || !id || this.savingPermission()) return;
    if (row.id === 'personal') {
      await this.setPersonalAccess(enabled);
      return;
    }
    const restore = this.permissions();
    this.permissions.update((list) => list.map((p) => (p.id === row.id ? { ...p, enabled } : p)));
    this.savingPermission.set(true);
    this.error.set(null);
    try {
      const overrides = { ...subject.permissionOverrides, [row.id]: enabled };
      const result = await this.auth().run(() => this.api.updateGrant(id, subject.grantId, { permissionOverrides: overrides }));
      if (!this.settle(result, restore, `${subject.displayName} deve confermare`)) return;
      this.membersRes.reload();
    } catch (err) {
      this.permissions.set(restore);
      this.error.set(errorMessage(err));
    } finally {
      this.savingPermission.set(false);
    }
  }

  /** Read access to the caller's personal account: on = invite as viewer, off = revoke that grant. */
  private async setPersonalAccess(enabled: boolean): Promise<void> {
    const personal = this.myPersonal();
    if (!personal) return;
    if (enabled) {
      // A grant comes only from an accepted invitation: open 8.5 on the personal account, read-only preselected.
      void this.router.navigate(['/accounts', personal.id, 'invite'], { queryParams: { role: 'readonly' } });
      return;
    }
    const grant = this.personalGrant();
    if (!grant) return;
    const restore = this.permissions();
    this.permissions.update((list) => list.map((p) => (p.id === 'personal' ? { ...p, enabled: false } : p)));
    this.savingPermission.set(true);
    this.error.set(null);
    try {
      const done = await this.auth().run(() => this.api.revokeGrant(personal.id, grant.grantId).then(() => true));
      if (!done) this.permissions.set(restore);
      else this.personalMembersRes.reload();
    } catch (err) {
      this.permissions.set(restore);
      this.error.set(errorMessage(err));
    } finally {
      this.savingPermission.set(false);
    }
  }

  protected async saveMember(): Promise<void> {
    const member = this.sheetMember()?.dto;
    const role = this.roleDraft();
    const id = this.id();
    if (!member || !role || !id || this.savingMember()) return;
    if (role === member.role) {
      this.sheetMember.set(null);
      return;
    }
    this.savingMember.set(true);
    this.error.set(null);
    try {
      const result = await this.auth().run(() => this.api.updateGrant(id, member.grantId, { role }));
      if (result === undefined) return;
      this.sheetMember.set(null);
      if (!result.applied) this.addNotice(result.approval, `${member.displayName} deve confermare`);
      this.membersRes.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
      this.sheetMember.set(null);
    } finally {
      this.savingMember.set(false);
    }
  }

  protected async removeMember(): Promise<void> {
    const member = this.sheetMember()?.dto;
    const id = this.id();
    if (!member || !id || this.savingMember()) return;
    this.savingMember.set(true);
    this.error.set(null);
    try {
      const done = await this.auth().run(() => this.api.revokeGrant(id, member.grantId).then(() => true));
      if (!done) return;
      this.sheetMember.set(null);
      this.membersRes.reload();
      this.sharesRes.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
      this.sheetMember.set(null);
    } finally {
      this.savingMember.set(false);
    }
  }

  /** Pending invitation waiting for the "Annulla" confirmation (F5: it was cancelled at the first tap). */
  protected readonly toRevoke = signal<InvitationDto | null>(null);
  protected readonly revokeOpen = linkedSignal(() => this.toRevoke() !== null);

  protected askRevoke(invitation: InvitationDto): void {
    this.toRevoke.set(invitation);
  }

  protected async revokeInvitation(): Promise<void> {
    const id = this.id();
    const invitation = this.toRevoke();
    if (!id || !invitation || this.revoking()) return;
    this.revoking.set(invitation.id);
    this.error.set(null);
    try {
      await this.api.revokeInvitation(id, invitation.id);
      this.toRevoke.set(null);
      this.invitationsRes.reload();
      this.snackbar.show(`Invito a ${invitation.email} annullato`);
    } catch (err) {
      this.toRevoke.set(null);
      this.error.set(errorMessage(err));
    } finally {
      this.revoking.set(null);
    }
  }

  protected async decide(approval: ApprovalDto, decision: 'approved' | 'rejected'): Promise<void> {
    if (this.deciding()) return;
    this.deciding.set(approval.id);
    this.error.set(null);
    try {
      const result = await this.auth().run(() => this.api.decide(approval.id, decision));
      if (!result) return;
      this.approvalsRes.reload();
      this.membersRes.reload();
      this.sharesRes.reload();
      if (result.status === 'approved' && approval.action === 'account.close') {
        this.afterClosed();
      } else {
        this.snackbar.show(decision === 'approved' ? 'Hai approvato la richiesta' : 'Hai rifiutato la richiesta');
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.deciding.set(null);
    }
  }

  /** "Modifica" opens the slider; "Fatto" saves the new split when it changed. */
  protected async toggleShares(): Promise<void> {
    if (!this.editingShares()) {
      this.editingShares.set(true);
      return;
    }
    const rows = this.shareRows();
    const id = this.id();
    const first = this.firstShare();
    if (!id || rows.length !== 2 || first === rows[0]!.pct) {
      this.editingShares.set(false);
      return;
    }
    this.savingShares.set(true);
    this.error.set(null);
    try {
      const result = await this.auth().run(() =>
        this.api.putShares(id, [
          { personId: rows[0]!.personId, shareBp: first * 100 },
          { personId: rows[1]!.personId, shareBp: (100 - first) * 100 },
        ]),
      );
      if (result === undefined) return;
      this.editingShares.set(false);
      this.sharesRes.reload();
      this.membersRes.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.savingShares.set(false);
    }
  }

  protected openClose(): void {
    this.closeError.set(null);
    this.closeOpen.set(true);
  }

  /**
   * One holder: the account closes at once. Several: the server opens an approval request (202) and the account stays
   * open until every other holder signs. Errors stay in the sheet, next to the button that caused them.
   */
  protected async closeAccount(): Promise<void> {
    const id = this.id();
    if (!id || this.closing()) return;
    this.closing.set(true);
    this.closeError.set(null);
    try {
      const result = await this.auth().run(() => this.api.closeAccount(id));
      if (result === undefined) return;
      this.closeOpen.set(false);
      if (result.applied) {
        this.afterClosed();
      } else {
        const who = waitingFor(result.approval);
        this.addNotice(result.approval, who);
        this.snackbar.show('Richiesta di chiusura inviata agli altri titolari');
      }
    } catch (err) {
      this.closeError.set(errorMessage(err));
    } finally {
      this.closing.set(false);
    }
  }

  /** Applied → true. Pending or cancelled → restore the switches (and note the pending request), false. */
  private settle<T>(result: Outcome<T> | undefined, restore: PermissionView[], who: string): boolean {
    if (result?.applied) return true;
    this.permissions.set(restore);
    if (result) this.addNotice(result.approval, who);
    return false;
  }

  private addNotice(approval: ApprovalDto, who: string): void {
    this.sentNotices.update((list) => [...list.filter((n) => n.id !== approval.id), this.noticeOf(approval, who)]);
    this.approvalsRes.reload();
  }

  private noticeOf(approval: ApprovalDto, who: string): PendingNotice {
    return {
      id: approval.id,
      action: approval.action,
      title: `${approvalTitle(approval.action)} in attesa di approvazione`,
      detail: who,
    };
  }

  /**
   * The account is closed: confirm it, move the app to another open account when this one was active, and leave for
   * the family view (closed accounts are not listed there). With no open account left, offer to create one.
   */
  private afterClosed(): void {
    const id = this.id();
    const name = this.title();
    const rows = this.household.accountRows().filter((a) => a.id !== id && a.status === 'active');
    let target = '/family';
    let message = `Conto ${name} chiuso`;
    if (id && this.household.activeAccountId() === id) {
      const next = rows.find((a) => a.kind === 'personal' && a.role === 'owner' && !a.isSimulated) ?? rows[0];
      if (next) {
        this.household.switchTo(next.id);
        message += `. Ora sei su ${next.name}`;
      } else {
        target = '/accounts/new';
        message += ': crea un nuovo conto per continuare';
      }
    }
    this.household.reload();
    this.snackbar.show(message);
    void this.router.navigateByUrl(target, { replaceUrl: true });
  }
}

/** "Giulia deve confermare · 1/2" from the approvers that have not decided yet. */
function waitingFor(approval: ApprovalDto): string {
  const names = (approval.decisions ?? [])
    .filter((d) => d.decision === 'pending' && d.person)
    .map((d) => d.person!.displayName);
  const who = names.length
    ? `${names.join(', ')} ${names.length > 1 ? 'devono' : 'deve'} confermare`
    : 'Gli altri titolari devono confermare';
  return `${who} · ${approval.approvals}/${approval.minApprovals}`;
}
