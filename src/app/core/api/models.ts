/**
 * API types shared across features (identity, household, accounts). Feature-specific DTOs live in each feature's
 * `data/` folder. Field names mirror the backend's camelCase JSON; amounts are numbers in EUR.
 */

export type Permission =
  | 'account.view'
  | 'balance.view'
  | 'reports.view'
  | 'portfolio.write'
  | 'plan.edit'
  | 'plan.approve'
  | 'budget.edit'
  | 'goals.edit'
  | 'agent.use'
  | 'agent.approve'
  | 'members.manage'
  | 'account.manage';

export type Role = 'owner' | 'co_owner' | 'viewer' | 'guardian' | 'beneficiary';
export type AccountKindDto = 'personal' | 'joint' | 'child' | 'sandbox';

export interface TokenResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  /** Access-token lifetime in seconds. */
  expiresIn: number;
  sessionId: string;
}

/** `POST /auth/login` answers this instead of tokens when the user has two-factor authentication on. */
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

export interface MeAccount {
  id: string;
  name: string;
  kind: AccountKindDto;
  status: string;
  color: string;
  isSimulated: boolean;
  role: Role;
  permissions: Permission[];
}

export interface Me {
  user: { id: string; email: string; emailVerified: boolean; totpEnabled: boolean; recoveryCodesRemaining?: number };
  person: { id: string; displayName: string; initials: string; color: string; householdRole: string };
  household: { id: string; name: string };
  accounts: MeAccount[];
  activeAccountId: string | null;
  strongAuthValid: boolean;
}

export interface PersonDto {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  kind: 'adult' | 'minor';
  householdRole: 'admin' | 'member' | 'external';
  birthDate: string | null;
  age: number | null;
  hasLogin: boolean;
  isMe: boolean;
}

export interface HouseholdDetail {
  id: string;
  name: string;
  persons: PersonDto[];
}

export interface AccountDto {
  id: string;
  householdId: string;
  householdName: string;
  name: string;
  kind: AccountKindDto;
  status: string;
  color: string;
  isSimulated: boolean;
  baseCurrency: string;
  beneficiaryPersonId: string | null;
  createdAt: string;
  role: Role;
  permissions: Permission[];
  /** `null` without `balance.view`. */
  totalValue: number | null;
}

export interface PreferencesDto {
  activeAccountId: string | null;
  activeHouseholdId: string | null;
  hideAmounts: boolean;
  aiMode: 'on_device' | 'cloud_anonymized' | 'cloud_full';
}

/** Italian label for a role, as the mockups show it. */
export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Proprietario',
  co_owner: 'Co-titolare',
  viewer: 'Sola lettura',
  guardian: 'Tutore',
  beneficiary: 'Beneficiario',
};
