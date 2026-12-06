import { ShapeName } from '../../../shared/ui/shape/shape-paths';

/** Per-profile presentation for the profile picker (1.6) and PIN unlock (1.7). */
export interface AuthProfileMeta {
  /** `Person.id` in `HouseholdStore`. */
  personId: string;
  /** Expressive shape of the big avatar. */
  shape: ShapeName;
  lastAccess: string;
}

/** Adult profiles that can sign in (children are managed from the parents' profiles). */
export const AUTH_PROFILES: readonly AuthProfileMeta[] = [
  { personId: 'papa', shape: 'cookie', lastAccess: 'ultimo accesso oggi' },
  { personId: 'mamma', shape: 'flower', lastAccess: 'ultimo accesso ieri' },
];

/**
 * Mock PIN check: any 6-digit PIN unlocks (e.g. "123456"), except "000000",
 * which is rejected to demo the wrong-PIN feedback.
 */
export const AUTH_REJECTED_PIN = '000000';
