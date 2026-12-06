/**
 * API shapes used by the accounts & family screens (8.1–8.6). They mirror the backend DTOs in
 * `backend/crates/api/src/routes/households/` (members, invitations, accounts, approvals) plus the few portfolio and
 * goal fields these screens read. JSON is camelCase, amounts are EUR numbers, dates ISO strings.
 */
import { AccountKindDto, Permission, Role } from '../../../core/api/models';

export interface PersonRefDto {
  id: string;
  displayName: string;
  initials: string;
  color: string;
}

/** `GET /accounts/{a}/members`: one live grant. */
export interface MemberDto {
  grantId: string;
  personId: string;
  displayName: string;
  initials: string;
  color: string;
  personKind: 'adult' | 'minor';
  householdRole: 'admin' | 'member' | 'external';
  hasLogin: boolean;
  isMe: boolean;
  role: Role;
  isHolder: boolean;
  permissions: Permission[];
  permissionOverrides: Partial<Record<Permission, boolean>>;
  approvalThreshold: number | null;
  expiresAt: string | null;
  /** Ownership share in basis points (10000 = 100%). */
  shareBp: number | null;
  grantedAt: string;
}

export interface ShareDto {
  personId: string;
  displayName: string;
  initials: string;
  color: string;
  shareBp: number;
  validFrom: string;
}

/** `GET/PUT /accounts/{a}/shares`. */
export interface SharesResponse {
  shares: ShareDto[];
  /** A share change waiting for the other holders. */
  pending: ApprovalDto | null;
}

/** A multi-signature request (`202 Accepted` body of writes that need other holders). */
export interface ApprovalDto {
  id: string;
  accountId: string;
  accountName: string;
  action: string;
  subjectId: string | null;
  payload: unknown;
  requestedBy: PersonRefDto | null;
  minApprovals: number;
  approvals: number;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'withdrawn';
  expiresAt: string | null;
  createdAt: string;
  resolvedAt: string | null;
  /** One row per approver, the requester included (already `approved`). */
  decisions: ApprovalDecisionDto[];
  myDecision: 'pending' | 'approved' | 'rejected' | null;
}

export interface ApprovalDecisionDto {
  person: PersonRefDto | null;
  decision: 'pending' | 'approved' | 'rejected';
  decidedAt: string | null;
}

/** `GET /approvals?scope=`: waiting for my decision (`mine`), opened by me (`created`), or both (`all`). */
export type ApprovalScope = 'mine' | 'created' | 'all';

export type InvitationRole = 'co_owner' | 'viewer' | 'guardian';

/** `GET /accounts/{a}/invitations`: pending, unexpired invitations. */
export interface InvitationDto {
  id: string;
  accountId: string;
  email: string;
  role: InvitationRole;
  permissionOverrides: Partial<Record<Permission, boolean>>;
  shareBp: number | null;
  accessExpiresAt: string | null;
  inviteExpiresAt: string;
  status: 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';
  invitedBy: PersonRefDto | null;
  createdAt: string;
}

/** `POST /accounts/{a}/invitations` (201): the plain token is returned only now. */
export interface CreatedInvitation extends InvitationDto {
  token: string;
  /** App route that opens the invitation (`/invitations/{token}`). */
  link: string;
}

/** `GET /invitations/{token}` (public): who invites to what, never amounts. */
export interface InvitationPreviewDto {
  householdName: string;
  accountName: string;
  accountKind: AccountKindDto;
  role: InvitationRole;
  inviter: PersonRefDto | null;
  /** The invited address: accepting needs a user signed in with it. */
  email: string;
  status: InvitationDto['status'];
  inviteExpiresAt: string;
}

export interface NewInvitation {
  email: string;
  role: InvitationRole;
  permissionOverrides?: Partial<Record<Permission, boolean>>;
  accessExpiry?: 'never' | '30d' | 'fiscal';
}

export interface NewAccountRequest {
  name: string;
  kind: AccountKindDto;
  color?: string;
  beneficiaryPersonId?: string;
}

export interface NewPersonRequest {
  displayName: string;
  /** `YYYY-MM-DD`, required for a minor. */
  birthDate?: string;
  kind?: 'adult' | 'minor';
  color?: string;
}

export interface GrantPatch {
  role?: Role;
  permissionOverrides?: Partial<Record<Permission, boolean>>;
}

/** `GET /accounts/{a}/child-policy`. */
export interface ChildPolicyDto {
  withdrawApprovals: number;
  beneficiaryViewAge: number;
  transferAge: number;
  transferNoticeDays: number;
  targetAmount: number | null;
  monthlyContribution: number | null;
  beneficiary: PersonRefDto | null;
  beneficiaryAge: number | null;
  guardians: PersonRefDto[];
  /** A change waiting for the other guardians' signatures. */
  pendingChange: ApprovalDto | null;
}

/** `PUT /accounts/{a}/child-policy`: the editable part of {@link ChildPolicyDto}. */
export type ChildPolicyInput = Pick<
  ChildPolicyDto,
  'withdrawApprovals' | 'beneficiaryViewAge' | 'transferAge' | 'transferNoticeDays' | 'targetAmount' | 'monthlyContribution'
>;

/** The goal fields 8.2 / 8.6 read (`GET /goals`, `GET /accounts/{a}/goals`). */
export interface GoalDto {
  id: string;
  accountId: string;
  name: string;
  icon: string;
  color: string;
  kind: string;
  targetAmount: number;
  deadline: string | null;
  expectedReturnPct: number;
  savedAmount: number;
  achievedAt: string | null;
  archivedAt: string | null;
  projection: {
    monthlyFunding: number;
    expectedReturnPct: number;
    progressPct: number;
    projectedCompletion: string | null;
  };
}

export interface FamilyGoalsDto {
  accounts: { accountId: string; accountName: string; goals: GoalDto[] }[];
}

export interface AccountGoalsDto {
  goals: GoalDto[];
}

/** The transaction fields 8.6 reads ("Chi ha contribuito quest'anno"). */
export interface TransactionDto {
  id: string;
  kind: string;
  tradeDate: string;
  amount: number;
  note: string | null;
  reversalOf: string | null;
  reversedBy: string | null;
}

export interface TransactionPage {
  items: TransactionDto[];
  nextCursor: string | null;
}
